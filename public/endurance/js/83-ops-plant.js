'use strict';
/* ==== 83-ops-plant.js ==== */
window.__halcyonFile = "83-ops-plant.js";
{ try {
// Note: OPS-PLANT (PLANT agent): physical utility plant: power, thermal loops, atmosphere compartments and boundaries, water, lighting and optics, biosphere, radiation and refuge, player hazards, ship-loss rule and the H.ops.world bindings view (OPS-CONTRACT.md §1, §6, §7, §9).
(() => {
  if (!H.ops) { H.error('83-ops-plant: H.ops core missing'); return; }
  const ops = H.ops, C = H.C;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const sat = (x) => clamp(x, 0, 1);
  const fin = (x, d = 0) => (Number.isFinite(x) ? x : d);
  const L6 = ['a', 'b', 'c', 'd', 'e', 'f'];
  const SIGMA = 5.670e-8, RG = 8.314, K0 = 273.15;
  const MW = [0.028, 0.032, 0.044, 0.018]; // Note: molar masses (kg/mol) of the tracked gases N2, O2, CO2, H2O.
  // Note: HAZ-SIM: trace species per compartment x = [CO mol, soot kg (aerosol), NH3 mol]; CO and NH3 count in pressure, soot moves with the gas.
  const MWCO = 0.028, MWNH3 = 0.017;
  const psat = (tc) => 0.61094 * Math.exp((17.625 * tc) / (tc + 243.04)); // Note: saturation vapour pressure (kPa) at tc degC (Magnus).
  const smooth = (e0, e1, x) => { const t = sat((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
  const shipLight = (h) => { h = ((h % 24) + 24) % 24; return smooth(6, 7.5, h) * (1 - smooth(19.5, 21, h)); };
  const wrapTau = (a) => { a %= C.TAU; return a < 0 ? a + C.TAU : a; };

  // ================================================================ state (everything mutable lives in S and is persisted as-is)
  let S = null;
  const REG = new Map(); // Note: id → static device definition (functions, params); never persisted.
  const COMPS = []; // Note: static compartment table {id, label, V, zone, sector, gShield, sShield, leak0, env}.
  const CIDX = {};
  const BNDS = []; // Note: static boundary part table {id, a, b, area, travel, leak, bus, circuit, kind, gate?, force}.
  const BIDX = {};
  const LOADS = new Map(); // Note: load handles by id (static wiring); their live state is S.loads[id].

  // ================================================================ catalogue helpers
  const MAN = (code) => 'IF-' + code.replace(/_/g, '-') + '-001';
  const obs = (type, unit, doc, x) => Object.assign({ kind: 'obs', type, unit, doc }, x || {});
  const setting = (type, unit, doc, x) => Object.assign({ kind: 'setting', type, unit, doc }, x || {});
  const op = (params, result, doc, x) => Object.assign({ kind: 'op', params, result, doc }, x || {});
  const par = (type, required, doc, x) => Object.assign({ type, required, doc }, x || {});
  // Note: folded interfaces are documented under a canonical service page (A55); they carry no IF- manual id.
  const FOLDED = new Set(['THM_CTL', 'THM_LOOP', 'PUMP_CTL', 'PWR_CB', 'PWR_BUS', 'PWR_STORE', 'PWR_CABLE', 'GATE_REL']);
  // Note: manual revision of a plant interface page when its text changed after rev 1 (the ifMan rev in 86-ops-content.js must equal it).
  const MAN_REV = { HAB_CTL: 2 };
  function iface(code, title, doc, members, refs) {
    return ops.catalog.define({ code, version: 1, title, doc, manual: FOLDED.has(code) ? null : MAN(code), manualRev: MAN_REV[code] || 1, owner: 'plant', refs: refs || [], members });
  }

  // ================================================================ diagnostics (PLANT codes: observed conditions, not causes)
  const DIAG = [
    ['E-PWR-0101', 'breaker tripped', 'breaker trip unit', 'The breaker opened on its own protection (instantaneous or time-overcurrent). The downstream circuit is unpowered until the breaker is closed or the circuit is fed from another source.', ['fault current from a damaged conductor', 'overload after circuit reassignment', 'transient on the conductor'], ['POWER-SERVICE §3']],
    ['E-PWR-0102', 'breaker re-tripped on close', 'breaker trip unit', 'A close command was executed and the breaker opened again within its instantaneous window: fault current was present at the moment of closing.', ['persistent short on the downstream conductor', 'faulted load'], ['POWER-SERVICE §3']],
    ['E-PWR-0103', 'bus not energised', 'switchboard monitor', 'The bus reports no voltage. Loads fed from it are unpowered.', ['feeder breaker open', 'generation and storage exhausted', 'bus damage'], ['POWER-SERVICE §3']],
    ['E-PWR-0104', 'circuit assignment refused', 'transfer switch', 'The requested source is not physically tied to the circuit transfer switch, or the switch did not complete its motion.', ['source not adjacent', 'transfer switch unpowered or damaged'], ['POWER-SERVICE §5']],
    ['E-PWR-0105', 'storage unavailable', 'storage controller', 'The storage unit is offline or at its discharge limit.', ['state of charge exhausted', 'unit damaged', 'charge limit setting'], ['POWER-SERVICE §5']],
    ['E-PWR-0106', 'load shedding active', 'load-shedding contactor panel', 'Loads of the reported priority were disconnected because available generation and storage could not supply the connected demand.', ['eclipse with low storage', 'generation damage', 'fuel-cell reactant exhausted'], ['POWER-SERVICE §5']],
    ['E-PWR-0107', 'undervoltage collapse', 'switchboard monitor', 'Bus voltage collapsed: the connected demand exceeded what generation, fuel cell and storage could deliver for longer than the converters\' 2 s overload rating.', ['power management program not shedding (host down, program changed)', 'sudden generation loss'], ['POWER-SERVICE §5']],
    ['E-THM-0201', 'high-temperature trip (software)', 'thermal controller', 'The controller software opened the protected-equipment interlock because the loop outlet temperature exceeded the configured high_temp_trip. This is a configurable software protection.', ['insufficient flow', 'reduced radiator rejection', 'heat load above design'], ['THERM-SERVICE §6']],
    ['E-THM-0202', 'low coolant / pump cavitation', 'pump monitor', 'Pump suction pressure is below its net positive suction head: delivered flow is reduced or absent.', ['coolant lost from a damaged component', 'relief valve venting'], ['THERM-SERVICE §6']],
    ['E-THM-0203', 'relief valve lifted', 'loop pressure relief (mechanical)', 'The mechanical pressure relief valve opened and vented coolant. This device is not configurable.', ['coolant boiling at loss of flow or rejection'], ['THERM-SERVICE §6']],
    ['E-THM-0204', 'configuration transfer rejected', 'thermal controller', 'The supplied record does not target this controller interface/version or its data is incomplete.', ['wrong record', 'incompatible interface version'], ['THERM-SERVICE §6', 'CTRL-LINK §4.2']],
    ['E-THM-0205', 'controller restarted', 'thermal controller', 'The controller lost supply voltage below its ride-through and restarted on its stored default configuration.', ['supply transient', 'supply interruption'], ['THERM-SERVICE §6', 'CTRL-LINK §4.2']],
    ['E-THM-0206', 'pump not responding', 'pump drive', 'The pump drive did not reach the commanded speed.', ['drive unpowered', 'pump stopped locally', 'mechanical damage'], ['THERM-SERVICE §6']],
    ['E-THM-0207', 'equipment over temperature', 'equipment thermal monitor', 'A cooled item exceeds its damage temperature; its condition degrades while this persists.', ['cooling lost', 'software trip disabled'], ['THERM-SERVICE §6']],
    ['E-ATM-0301', 'low total pressure', 'atmosphere monitor', 'Compartment total pressure is below its alarm band.', ['leak or breach', 'makeup gas exhausted', 'boundary open to a lower-pressure volume'], ['ECLSS-SERVICE §4']],
    ['E-ATM-0302', 'low oxygen partial pressure', 'atmosphere monitor', 'ppO2 below the alarm band.', ['O2 makeup unavailable', 'dilution', 'biological consumption'], ['ECLSS-SERVICE §4']],
    ['E-ATM-0303', 'high carbon dioxide', 'atmosphere monitor', 'ppCO2 above the alarm band.', ['CO2 removal offline', 'garden photosynthesis low', 'ventilation stopped'], ['ECLSS-SERVICE §4']],
    ['E-ATM-0304', 'makeup store low', 'gas store monitor', 'A makeup gas store is below its reserve.', ['sustained leak', 'store damage'], ['ECLSS-SERVICE §4']],
    ['E-ATM-0305', 'rapid pressure decay', 'atmosphere monitor', 'Compartment pressure is falling faster than the leak-alarm rate; auto boundaries of this compartment were commanded closed by the normal controller.', ['breach', 'boundary open to vacuum'], ['ECLSS-SERVICE §4', 'BOUNDARY-SERVICE §3']],
    ['E-ATM-0306', 'isolation incomplete', 'life-support controller', 'Not every boundary required for the requested sector isolation reports sealed.', ['boundary blocked or unpowered', 'membrane cannot deploy against pressure difference'], ['BOUNDARY-SERVICE §3']],
    ['E-ATM-0307', 'treatment unit offline', 'ECLSS unit', 'The treatment unit is not processing (unpowered, off or damaged).', ['supply lost', 'mode set off'], ['ECLSS-SERVICE §4']],
    ['E-BND-0401', 'boundary stalled', 'boundary drive', 'The actuator stopped before reaching the commanded position.', ['pressure difference exceeds drive force', 'mechanical damage', 'obstruction'], ['BOUNDARY-SERVICE §3']],
    ['E-BND-0402', 'pressure interlock refused', 'boundary controller (software)', 'The configurable pressure-difference interlock refused to open the boundary.', ['pressure difference above dp_limit'], ['BOUNDARY-SERVICE §3']],
    ['E-BND-0403', 'boundary drive unpowered', 'boundary controller', 'The boundary drive has no supply; it holds its present position.', ['circuit breaker open', 'bus not energised'], ['BOUNDARY-SERVICE §3', 'POWER-SERVICE §3']],
    ['E-BND-0404', 'seal not achieved', 'boundary seal monitor', 'The boundary reports closed but its seal does not hold.', ['seal damage', 'membrane damage'], ['BOUNDARY-SERVICE §3']],
    ['E-BND-0405', 'boundary motion timeout', 'boundary controller', 'The commanded motion did not complete within the drive time limit.', ['stall', 'no supply'], ['BOUNDARY-SERVICE §3']],
    ['E-BND-0410', 'emergency release: battery depleted', 'gate release unit', 'The gate\'s emergency release battery has no complete open/close cycle left; the leaf did not move. The battery recharges from the gate circuit while it is powered.', ['three releases used', 'gate circuit unpowered for a long time'], ['BOUNDARY-SERVICE §3', 'POWER-SERVICE §3']],
    ['E-BND-0411', 'emergency release: pressure difference', 'gate release unit', 'The pressure difference across the gate is above the release interlock threshold (hardware, not a program setting); the leaf did not move.', ['sector isolation with a pressure difference', 'breach on one side'], ['BOUNDARY-SERVICE §3']],
    ['E-BND-0412', 'emergency release: membrane deployed', 'gate release unit', 'The sector isolation membrane of the gate is deployed or moving; the release does not open the pedestrian leaf into a sealed arch.', ['sector isolated', 'membrane moving'], ['BOUNDARY-SERVICE §3']],
    ['E-BND-0413', 'emergency release: leaf jammed or damaged', 'gate release unit', 'The leaf is jammed or its drive is damaged; the release cannot move it.', ['debris in the track', 'impact damage'], ['BOUNDARY-SERVICE §3']],
    ['E-WTR-0501', 'tank low', 'water tank monitor', 'Tank level below its low alarm.', ['consumption above recovery', 'leak', 'transfer'], ['WATER-SERVICE §3']],
    ['E-WTR-0502', 'transfer incomplete', 'water controller', 'The requested volume was not delivered (source empty, destination full or pump stopped).', ['source empty', 'destination full', 'pump unpowered'], ['WATER-SERVICE §3']],
    ['E-WTR-0503', 'pump no flow', 'pump monitor', 'The pump is commanded on but reports no flow.', ['drive unpowered', 'suction dry'], ['WATER-SERVICE §3']],
    ['E-WTR-0504', 'treatment offline', 'water processor', 'Water treatment is not processing.', ['unpowered', 'grey water tank empty'], ['WATER-SERVICE §3']],
    ['E-LGT-0601', 'lighting circuit unpowered', 'lighting controller', 'The luminaires have no supply.', ['breaker open', 'bus not energised', 'load shed'], ['POWER-SERVICE §3']],
    ['E-LGT-0602', 'optics not tracking', 'optics drive', 'A motorised optic is not at its commanded attitude.', ['drive unpowered', 'damage', 'mode park'], ['GARDEN-CARE §2']],
    ['E-BIO-0701', 'garden stress', 'garden monitor', 'Garden health target is below its normal band because of light, water, aeration or temperature.', ['light delivery reduced', 'irrigation reduced', 'circulation fans stopped'], ['GARDEN-CARE §2']],
    ['E-BIO-0702', 'care routine suspended', 'garden care controller', 'The garden care routine is not running.', ['routine set off', 'care robots unpowered'], ['GARDEN-CARE §2']],
    ['E-RAD-0801', 'dose-rate alarm', 'radiation monitor', 'Measured dose rate exceeds the monitor alarm_threshold. The monitor reports only the radiation its detector responds to.', ['solar particle event', 'shielding reduced'], ['RAD-REFUGE §2']],
    ['E-RAD-0802', 'monitor saturated', 'radiation monitor', 'The detector is at its upper range limit; the true dose rate may be higher than reported.', ['very intense particle flux'], ['RAD-REFUGE §2']],
    ['E-RAD-0803', 'refuge not sealed', 'refuge controller', 'Shelter mode was requested but the refuge shield door did not close.', ['door blocked or unpowered'], ['RAD-REFUGE §2']],
    ['E-PWR-0108', 'storage over temperature', 'battery management', 'A battery string reports cell temperature above 60 degC. Above about 80 degC the cells heat themselves (decomposition); at about 150 degC they vent and can burn.', ['loop A cooling reduced', 'sustained high discharge', 'fire in Switchgear & Storage'], ['POWER-SERVICE §5', 'FIRE-SAFETY §3']],
    ['E-FIR-1001', 'fire alarm', 'fire detector (smoke / CO) or manual trigger', 'A compartment fire detector measured smoke optical density or carbon monoxide above its alarm limit for 10 s, or the alarm was triggered manually. The alarm does not locate the source inside the compartment.', ['fire or smouldering', 'overheated equipment', 'smoke carried from a neighbouring volume'], ['FIRE-SAFETY §1', 'FIRE-SAFETY §2']],
    ['E-FIR-1002', 'fire confirmed', 'fire detection panel', 'A second, independent criterion confirmed the alarm: flame detector, heat above 57 degC or CO above 150 ppm. Fixed water mist in auto mode discharges on confirmation.', ['flaming fire'], ['FIRE-SAFETY §2', 'FIRE-SAFETY §3']],
    ['E-FIR-1003', 'ventilation stopped', 'fire detection panel (normal controller)', 'On the alarm the panel closed the ventilation openings of the compartment that were in auto (zone HVAC damper, gate ducts or supply duct). They stay closed until the zone is reset.', ['vent_stop enabled'], ['FIRE-SAFETY §2']],
    ['E-FIR-1004', 'water mist discharging', 'fixed water-mist system', 'The zone water-mist system is discharging from the reserve water tank.', ['automatic discharge on a confirmed fire', 'manual discharge'], ['FIRE-SAFETY §3', 'WATER-SERVICE §3']],
    ['E-FIR-1005', 'water mist not delivering', 'water-mist pump skid', 'A discharge is requested but no water flows.', ['pump has no supply', 'reserve tank empty', 'pump skid damaged'], ['FIRE-SAFETY §3']],
    ['E-FIR-1006', 'vent refused', 'life-support controller (software)', 'The vent operation was refused because the zone is not sealed (door and HVAC damper must report sealed). The interlock is configurable (vent_interlock).', ['door open or unsealed', 'damper open'], ['FIRE-SAFETY §5']],
    ['E-FIR-1007', 'fire panel on battery', 'fire detection panel', 'The panel charger has no supply; detection runs on the panel battery (24 h).', ['bus s1 or its eclss circuit unpowered'], ['FIRE-SAFETY §2']],
    ['E-FIR-1008', 'fire panel battery low', 'fire detection panel', 'Panel battery below 10 %. Detection stops when it is empty.', ['charger supply lost for many hours'], ['FIRE-SAFETY §2']],
    ['E-FIR-1009', 'zone isolation incomplete', 'fire detection panel', 'Not every boundary of the zone reports sealed after isolate_zone.', ['boundary blocked, unpowered or seal damaged'], ['FIRE-SAFETY §2', 'BOUNDARY-SERVICE §3']],
    ['E-FIR-1010', 'vent or repressurisation incomplete', 'life-support controller', 'The vent valve or damper did not complete the requested motion, or the pressure did not reach the target.', ['valve unpowered or damaged', 'damper stalled'], ['FIRE-SAFETY §5']],
    ['E-TOX-1101', 'carbon monoxide high', 'atmosphere monitor', 'Compartment CO above 55 ppm (1 h exposure limit).', ['fire or smouldering', 'battery venting', 'trace-contaminant control offline'], ['FIRE-SAFETY §4']],
    ['E-TOX-1102', 'ammonia detected', 'fire detector (NH3 cell)', 'Compartment NH3 above the detector limit for 10 s.', ['ammonia line release through both walls', 'ammonia carried from a neighbouring volume'], ['FIRE-SAFETY §6', 'THERM-NH3 §2']],
    ['E-TOX-1103', 'ammonia annulus leak', 'ammonia line annulus monitor', 'The annulus between the two walls of an ammonia line departs from its 100 kPa nitrogen blanket: one wall leaks. The other wall still contains the ammonia.', ['inner wall leak (annulus pressure up)', 'outer wall leak (annulus pressure down)'], ['THERM-NH3 §2']],
    ['E-TOX-1104', 'ammonia line isolated', 'loop valve controller', 'The isolation valves of the ammonia line were commanded closed. The loop loses its radiator path until they reopen.', ['release detected in the pipeway', 'annulus leak with auto_isolate annulus', 'isolate() command'], ['THERM-NH3 §3']],
    ['E-TOX-1105', 'ammonia relief lifted', 'ammonia line relief (mechanical)', 'Line pressure passed 38 bar and the relief valve vents ammonia outboard.', ['loop outlet above about 75 degC (heat rejection lost)'], ['THERM-NH3 §3']],
    ['E-TOX-1106', 'oxygen line leak', 'gas line pressure monitor', 'The oxygen line reports pressure decay: oxygen escapes into the surrounding volume.', ['line damage'], ['FIRE-SAFETY §4', 'ECLSS-SERVICE §4']],
  ];
  for (const [code, title, reporter, semantics, causes, refs] of DIAG) ops.diag.define({ code, owner: 'plant', title, reporter, semantics, causes, refs, manual: null });
  // Note: raise a device diagnostic at most once per key until cleared (conditions, not every tick).
  function raiseOnce(key, code, device, detail) {
    if (!S) return null;
    if (S.latch[key]) return null;
    S.latch[key] = ops.clock.t;
    return ops.diag.raise({ code, device, detail });
  }
  const clearLatch = (key) => { if (S && S.latch[key]) delete S.latch[key]; };
  // Note: FINAL-INT: interned "prefix + id" strings for keys built every tick (latches, breaker ids), so the hot loops do not hash fresh strings.
  const KEYS = new Map();
  function kcat(a, b) { let m = KEYS.get(a); if (!m) KEYS.set(a, (m = new Map())); let k = m.get(b); if (k === undefined) { k = a + b; if (m.size < 4096) m.set(b, k); } return k; }

  // ================================================================ interface catalogue (PLANT, contract §6)
  const FR = (doc, def, rec, x) => setting('FRACTION', '%', doc, Object.assign({ default: def, range: { recommended: rec, limits: [0, 100] } }, x || {}));
  const TEMP_SET = (doc, def, rec, lim, x) => setting('TEMPERATURE', 'degC', doc, Object.assign({ default: def, range: { recommended: rec, limits: lim } }, x || {}));
  function defineCatalogue() {
    ops.types.define('THM_CFG', { title: 'Thermal controller configuration record', doc: 'Record holding THM_CTL settings (pump_speed, setpoint, high_temp_trip, trip_enabled, mode) and its target interface/version and device.', owner: 'plant' });
    ops.types.define('CIRCUIT', { title: 'Power circuit', doc: 'A switchable distribution circuit (power.circuit.<bus>.<name>) with its own feeder breaker and a transfer switch to an adjacent bus.', owner: 'plant' });
    ops.types.define('SECTOR', { title: 'Ring sector', doc: 'Ring sector s1..s6 bounded by the two gates at chunks 16k+4 and 16k+12.', owner: 'plant' });

    iface('THM_CTL', 'Thermal controller interface', 'Embedded loop controller: commands its pump, regulates supply temperature with the radiator bypass valve, and holds a configurable software high-temperature trip. Restarts on its stored default configuration after a supply interruption.', {
      restore_configuration: op({ source: par('THM_CFG', true, 'Configuration record to load. Use the record ID from the installation record or baseline list.') }, 'OP<CFG_XFER>', 'Transfer a stored configuration record into the controller and apply it.', { cap: 'thermal', completion: 'done when the controller acknowledges the applied configuration; stays running without acknowledgement (no path); failed when the record is incompatible', errors: ['E-THM-0204', 'E-LINK-0217'], refs: ['THERM-SERVICE §6', 'CTRL-LINK §4.2'] }),
      reset_trip: op({}, 'OP<TRIP_RESET>', 'Clear a latched software high-temperature trip.', { cap: 'thermal', completion: 'done when the interlock is released (it re-trips if the condition persists)', errors: ['E-THM-0201'] }),
      pump_speed: FR('Commanded pump speed in regulate/fixed mode.', 80, [50, 100], { cap: 'thermal', errors: ['E-THM-0206'] }),
      setpoint: TEMP_SET('Loop supply (inlet) temperature regulated by the bypass valve.', 16, [12, 20], [-20, 80], { cap: 'thermal' }),
      high_temp_trip: TEMP_SET('Software protection: outlet temperature above which the protected-equipment interlock opens.', 48, [40, 55], [0, 150], { cap: 'thermal', protection: 'software', errors: ['E-THM-0201'] }),
      trip_enabled: setting('BOOL', null, 'Software protection enable. Disabling it does not disable the mechanical relief valve or equipment damage limits.', { cap: 'thermal', default: true, protection: 'software' }),
      mode: setting('ENUM', null, 'Controller mode: regulate (bypass holds setpoint at pump_speed), fixed (bypass full to radiator), default (stored factory configuration).', { cap: 'thermal', values: ['regulate', 'fixed', 'default'], default: 'regulate' }),
      link_status: obs('ENUM', null, 'Controller network link state as seen by the controller: up, degraded (one of two installed links lost) or down.', { values: ['up', 'degraded', 'down'] }),
      config_source: obs('TEXT', null, 'Record ID of the applied configuration, or "default".'),
      tripped: obs('BOOL', null, 'Software high-temperature interlock latched.', { tripTitle: 'HIGH-TEMP TRIP (SOFTWARE)' }),
      bypass: obs('FRACTION', '%', 'Fraction of loop flow routed through the radiator.'),
    }, ['THERM-SERVICE §6', 'CTRL-LINK §4.2']);
    iface('THM_LOOP', 'Thermal loop interface', 'Instrumented coolant loop: loop sensors report on the sector plant network independently of the loop controller.', {
      flow: obs('FLOW', 'L/s', 'Measured coolant volumetric flow.'),
      outlet_temperature: obs('TEMPERATURE', 'degC', 'Coolant temperature leaving the heat loads (to the radiator).'),
      inlet_temperature: obs('TEMPERATURE', 'degC', 'Coolant temperature supplied to the heat loads.'),
      coolant_mass: obs('MASS', 'kg', 'Coolant inventory from accumulator level.'),
      heat_load: obs('POWER', 'kW', 'Heat absorbed from connected equipment.'),
      rejection: obs('POWER', 'kW', 'Heat rejected by the radiator path.'),
      fill: op({ mass: par('MASS', true, 'Coolant mass to add from the coolant reserve.', { unit: 'kg' }) }, 'OP<FILL>', 'Make up coolant from the reserve tank with the fill pump (0.5 kg/s). Does not repair leaks: coolant added to a leaking loop is lost too.', { cap: 'thermal', completion: 'done when the mass is delivered; failed when the reserve empties or the fill pump has no supply', errors: ['E-THM-0202'], refs: ['THERM-SERVICE §6'] }),
    }, ['THERM-SERVICE §6']);
    iface('THM_RAD', 'Radiator panel interface', 'Exterior radiator panel set; sections isolate automatically through mechanical excess-flow fuses when punctured.', {
      condition: obs('FRACTION', '%', 'Fraction of panel sections in service.'),
      area: obs('NUM', 'm2', 'Active radiating area (m2).'),
      rejection: obs('POWER', 'kW', 'Heat rejected.'),
      panel_temperature: obs('TEMPERATURE', 'degC', 'Mean panel temperature.'),
    }, ['THERM-SERVICE §6']);
    iface('THM_HX', 'Heat exchanger interface', 'Interface heat exchanger between the internal water loop (cold plates, HVAC coils) and the exterior glycol loop.', {
      effectiveness: obs('FRACTION', '%', 'Heat-transfer effectiveness at the present flow.'),
      condition: obs('FRACTION', '%', 'Fouling/condition factor (100 % clean).'),
      approach: obs('TEMPERATURE', 'degC', 'Temperature difference between equipment side and coolant supply (mean of connected equipment).'),
    }, ['THERM-SERVICE §6']);
    iface('PUMP_CTL', 'Pump control interface', 'Variable-speed pump drive. With reference remote it follows PUMP_DRV drive_request (its controlling program); with reference local it runs at the hand speed. stop() is a local latch that holds regardless.', {
      speed: FR('Hand (local) speed of the drive, used while reference is local.', 50, [30, 100], {}),
      reference: setting('ENUM', null, 'Drive reference source: remote follows PUMP_DRV drive_request (the controlling program), local runs at the hand speed (service selector HAND).', { values: ['remote', 'local'], default: 'remote' }),
      start: op({}, 'OP<PUMP>', 'Release the local stop latch and run.', { completion: 'done when the drive reports running', errors: ['E-THM-0206', 'E-WTR-0503'] }),
      stop: op({}, 'OP<PUMP>', 'Latch the drive stopped.', { completion: 'done when the drive reports stopped' }),
      flow: obs('FLOW', 'L/s', 'Delivered flow.'),
      current: obs('CURRENT', 'A', 'Drive input current.'),
      actual_speed: obs('FRACTION', '%', 'Measured shaft speed.'),
      control_source: obs('TEXT', null, 'Who wrote the drive reference last: controller id or local.'),
    }, ['THERM-SERVICE §6', 'WATER-SERVICE §3']);
    iface('PWR_BUS', 'Power bus interface', 'Distribution bus with switchable circuits. Circuit transfer switches tie each circuit to its normal bus or an adjacent bus (feeder breaker power.cb.<bus>.tie).', {
      voltage: obs('VOLTAGE', 'V', 'Bus voltage.'),
      load: obs('POWER', 'kW', 'Supplied load.'),
      energised: obs('BOOL', null, 'Bus has supply.'),
      assign_circuit: op({ circuit: par('CIRCUIT', true, 'Circuit ID (power.circuit.<bus>.<name>) from the one-line drawing.'), source: par('PWR_BUS', true, 'Bus to feed the circuit from: its normal bus or an adjacent sector bus.') }, 'OP<CIRCUIT>', 'Move a circuit to another source bus with its motor-operated transfer switch (~8 s).', { cap: 'power', completion: 'done when the transfer switch reports the new position', errors: ['E-PWR-0104'], refs: ['POWER-SERVICE §5'] }),
    }, ['POWER-SERVICE §3', 'POWER-SERVICE §5']);
    iface('PWR_STORE', 'Energy storage interface', 'Battery storage string with charge controller.', {
      charge: obs('FRACTION', '%', 'State of charge.'),
      power: obs('POWER', 'kW', 'Terminal power, positive discharging, negative charging.'),
      energy: obs('ENERGY', 'kWh', 'Stored energy.'),
      charge_limit: FR('Upper state of charge the charger stops at.', 95, [80, 95], { cap: 'power' }),
      priority: setting('INT', null, 'Discharge order (1 first).', { cap: 'power', default: 1, range: { recommended: [1, 2], limits: [1, 9] } }),
    }, ['POWER-SERVICE §5']);
    iface('PWR_GEN', 'Generation interface', 'Photovoltaic drum section or regenerative fuel cell.', {
      output: obs('POWER', 'kW', 'Electrical output.'),
      condition: obs('FRACTION', '%', 'Fraction of rated capacity available.'),
      reactant: obs('FRACTION', '%', 'Fuel-cell reactant inventory (fuel cells only).'),
      mode: setting('ENUM', null, 'Fuel cell: auto (runs when generation is short), on, off. PV: ignored.', { cap: 'power', values: ['auto', 'on', 'off'], default: 'auto' }),
    }, ['POWER-SERVICE §5']);
    iface('PWR_CB', 'Circuit breaker interface', 'Motor-operated breaker with a physical trip unit (overcurrent, fault current). The trip unit is not configurable.', {
      state: obs('ENUM', null, 'Breaker position.', { values: ['closed', 'open', 'tripped'] }),
      trip_count: obs('INT', null, 'Trips since installation.'),
      current: obs('CURRENT', 'A', 'Through current.'),
      priority: setting('INT', null, 'Load-shedding priority of the circuit behind this breaker (1 essential … 4 deferrable; 0 = each load keeps its own).', { cap: 'power', default: 0, range: { recommended: [0, 4], limits: [0, 4] } }),
      close: op({}, 'OP<BREAKER>', 'Close the breaker (charged spring, ~0.5 s).', { cap: 'power', completion: 'done when closed and holding; failed if it re-trips on a persisting fault', errors: ['E-PWR-0102'], refs: ['POWER-SERVICE §3'] }),
      open: op({}, 'OP<BREAKER>', 'Open the breaker.', { cap: 'power', completion: 'done when open' }),
    }, ['POWER-SERVICE §3']);
    iface('PWR_CABLE', 'Power conductor interface', 'Instrumented feeder conductor (insulation monitor).', {
      condition: obs('FRACTION', '%', 'Conductor integrity.'),
      insulation: obs('FRACTION', '%', 'Insulation resistance relative to new.'),
      fault: obs('BOOL', null, 'Insulation monitor reports a persistent fault.'),
    }, ['POWER-SERVICE §3']);
    iface('PWR_CTL', 'Power management interface', 'Source selection and load-priority shedding executed by the power management host.', {
      mode: obs('ENUM', null, 'Supply mode.', { values: ['SUN', 'ECLIPSE', 'SHED', 'COLLAPSE'] }),
      generation: obs('POWER', 'kW', 'Total generation.'),
      load: obs('POWER', 'kW', 'Total supplied load.'),
      shed_level: obs('INT', null, 'Lowest priority still supplied (4 = nothing shed).'),
      shed_soc: FR('Storage charge below which priority-4 loads are shed.', 25, [15, 35], { cap: 'power' }),
      fc_mode: setting('ENUM', null, 'Fuel-cell source selection.', { cap: 'power', values: ['auto', 'on', 'off'], default: 'auto' }),
    }, ['POWER-SERVICE §5']);
    iface('CTL_HOST', 'Controller host interface', 'Supervisory controller computer that hosts installed routines and rules (UPS-backed).', {
      status: obs('ENUM', null, 'Host state.', { values: ['running', 'ups', 'down'] }),
      ups: obs('FRACTION', '%', 'Hold-up battery charge.'),
    }, ['CTRL-LINK §4.2']);
    iface('ATM_CTL', 'Atmosphere control interface', 'ECLSS treatment unit: pressure and O2 makeup, CO2 removal/return, humidity condensation, ventilation fans; sector isolation through the gate boundaries.', {
      pressure: obs('PRESSURE', 'kPa', 'Mean total pressure of the served ring volumes.'),
      o2: obs('FRACTION', '%', 'O2 fraction by volume.'),
      co2: obs('PRESSURE', 'kPa', 'CO2 partial pressure.'),
      humidity: obs('FRACTION', '%', 'Relative humidity.'),
      temperature: obs('TEMPERATURE', 'degC', 'Return-air temperature.'),
      o2_setpoint: FR('Target O2 fraction for makeup.', 24, [21, 25], { cap: 'lifesupport' }),
      pressure_setpoint: setting('PRESSURE', 'kPa', 'Ring total pressure target for N2 makeup.', { cap: 'lifesupport', default: 88, range: { recommended: [84, 90], limits: [0, 110] } }),
      fan_speed: FR('Ventilation fan speed (mixing, HVAC, duct distribution).', 70, [50, 100], { cap: 'lifesupport' }),
      unit_mode: setting('ENUM', null, 'auto (backup takes over when primary is not processing), on, standby, off.', { cap: 'lifesupport', values: ['auto', 'on', 'standby', 'off'], default: 'auto' }),
      n2_makeup: setting('BOOL', null, 'Gas-processing stage: nitrogen makeup valve enabled.', { cap: 'lifesupport', default: true }),
      o2_makeup: setting('BOOL', null, 'Gas-processing stage: oxygen makeup (LOX / electrolysis) enabled.', { cap: 'lifesupport', default: true }),
      co2_removal: setting('BOOL', null, 'Gas-processing stage: CO2 capture and carbon-bank return enabled.', { cap: 'lifesupport', default: true }),
      humidity_control: setting('BOOL', null, 'Gas-processing stage: condensing heat exchangers enabled.', { cap: 'lifesupport', default: true }),
      isolate_sector: op({ sector: par('ENUM', true, 'Ring sector to isolate.', { values: ['s1', 's2', 's3', 's4', 's5', 's6'] }) }, 'OP<ISOLATION>', 'Close membranes, pedestrian leaves and ducts of both gates bounding the sector.', { cap: 'lifesupport', completion: 'done when every part reports sealed; running while boundaries move; failed if a part is blocked', errors: ['E-ATM-0306', 'E-BND-0401'], refs: ['BOUNDARY-SERVICE §3'] }),
      restore_sector: op({ sector: par('ENUM', true, 'Ring sector to reopen.', { values: ['s1', 's2', 's3', 's4', 's5', 's6'] }) }, 'OP<ISOLATION>', 'Return both bounding gates to auto (membranes stowed, ducts open).', { cap: 'lifesupport', completion: 'done when the parts report open', errors: ['E-BND-0401', 'E-BND-0402'] }),
      processing: obs('BOOL', null, 'Unit is treating air.'),
      vent_module: op({ module: par('ENUM', true, 'Sealed zone to vent to space.', { values: ZONE_KEYS.slice() }) }, 'OP<VENT>', 'Open the zone hull vent valve to space (fire or ammonia response). The zone door and HVAC damper must report sealed unless vent_interlock is disabled. Everything in the zone is exposed to vacuum.', { cap: 'lifesupport', completion: 'done when the zone pressure is below 5 kPa; failed when the valve does not open', errors: ['E-FIR-1006', 'E-FIR-1010'], refs: ['FIRE-SAFETY §5'] }),
      repress_module: op({ module: par('ENUM', true, 'Zone to repressurise from its parent volume.', { values: ZONE_KEYS.slice() }) }, 'OP<VENT>', 'Close the vent valve and equalise through the HVAC damper (the damper interlock is overridden for this operation). Uses the parent volume air and ECLSS makeup.', { cap: 'lifesupport', completion: 'done when the pressure difference to the parent volume is below 1 kPa', errors: ['E-FIR-1010'], refs: ['FIRE-SAFETY §5'] }),
      vent_interlock: setting('BOOL', null, 'Software interlock: vent_module needs a sealed zone.', { cap: 'lifesupport', default: true, protection: 'software' }),
      // Note: C12-PLANT-A: unit run command and zone sensors used by the installed ECLSS regulation program.
      run_request: setting('BOOL', null, 'Run command of the unit (written by the ECLSS regulation program). The unit processes while commanded, supplied and intact.', { default: false }),
      dry_pressure_ref: obs('PRESSURE', 'kPa', 'Dry-gas pressure of the served ring volumes referred to 22 degC (gas inventory; diurnal warming does not change it).'),
      ppo2_ref: obs('PRESSURE', 'kPa', 'O2 partial pressure of the served ring volumes referred to 22 degC.'),
      garden_dry_pressure_ref: obs('PRESSURE', 'kPa', 'ECLSS-A garden riser: dry-gas pressure of the Hub Garden and spindle referred to 23 degC.'),
      garden_ppo2_ref: obs('PRESSURE', 'kPa', 'ECLSS-A garden riser: O2 partial pressure of the Hub Garden and spindle referred to 23 degC.'),
      garden_co2: obs('PRESSURE', 'kPa', 'ECLSS-A garden riser: CO2 partial pressure of the Hub Garden and spindle.'),
      garden_humidity: obs('FRACTION', '%', 'ECLSS-A garden riser: relative humidity of the Hub Garden and spindle.'),
    }, ['ECLSS-SERVICE §4', 'BOUNDARY-SERVICE §3', 'FIRE-SAFETY §5']);
    iface('ATM_MON', 'Atmosphere monitor interface', 'Compartment sensor post (continuous per isolatable compartment).', {
      pressure: obs('PRESSURE', 'kPa', 'Total pressure.'),
      o2: obs('FRACTION', '%', 'O2 fraction by volume.'),
      ppo2: obs('PRESSURE', 'kPa', 'O2 partial pressure.'),
      co2: obs('PRESSURE', 'kPa', 'CO2 partial pressure.'),
      humidity: obs('FRACTION', '%', 'Relative humidity.'),
      temperature: obs('TEMPERATURE', 'degC', 'Air temperature.'),
      dose_rate: obs('DOSE_RATE', 'uSv/h', 'Local dose rate (area monitor estimate).'),
      co: obs('NUM', 'ppm', 'Carbon monoxide (electrochemical cell), parts per million by volume.'),
      nh3: obs('NUM', 'ppm', 'Ammonia, parts per million by volume.'),
      smoke: obs('NUM', '1/m', 'Smoke optical density per metre at the post (0 clear; 0.1 hazy; above 0.5 dense).'),
      pressure_rate: obs('NUM', 'kPa/min', 'Rate of change of total pressure over the last 5 s sampling window (negative when falling).'),
      leak_alarm: setting('BOOL', null, 'Rapid-decay alarm latch written by the leak-response program; each rising edge reports E-ATM-0305. Write FALSE to rearm.', { cap: 'lifesupport', default: false }),
    }, ['ECLSS-SERVICE §4', 'FIRE-SAFETY §4']);
    const ZK = COMPS.filter((c) => !/^atm\.lock\./.test(c.id)).map((c) => zoneKey(c.id));
    const NUMS = (unit, doc, def, lim, x) => setting('NUM', unit, doc, Object.assign({ default: def, range: { recommended: lim, limits: [0, 1e6] } }, x || {}));
    iface('FIR_DET', 'Fire detector interface', 'Compartment fire and toxic-gas detector head (aspirating smoke sampling, CO and NH3 cells, heat, flame detectors in zones) on the fire panel loop, powered by the panel independently of the sector buses.', {
      smoke: obs('NUM', '1/m', 'Smoke optical density per metre (plume near field in open volumes).'),
      co: obs('NUM', 'ppm', 'Carbon monoxide.'),
      nh3: obs('NUM', 'ppm', 'Ammonia.'),
      temperature: obs('TEMPERATURE', 'degC', 'Air temperature at the head.'),
      // Note: C12-PLANT-A: alarm, confirmed and the other zone registers are panel memory written by the installed fire_detection program; rising edges report E-FIR-1001/E-TOX-1102, E-FIR-1002 and E-FIR-1003 and fire the ALARM/CONFIRMED/CLEAR events.
      alarm: setting('BOOL', null, 'Alarm latched (smoke, CO, NH3 or manual); written by the fire_detection program. A rising edge reports E-FIR-1001 (E-TOX-1102 for NH3) and fires ALARM; a falling edge fires CLEAR.', { cap: 'lifesupport', default: false }),
      confirmed: setting('BOOL', null, 'Second criterion met (flame, heat above 57 degC or CO above 150 ppm); written by the fire_detection program. A rising edge reports E-FIR-1002 and fires CONFIRMED.', { cap: 'lifesupport', default: false }),
      state: obs('ENUM', null, 'normal, alarm or confirmed.', { values: ['normal', 'alarm', 'confirmed'] }),
      alarm_kind: setting('ENUM', null, 'What latched the alarm.', { cap: 'lifesupport', values: ['none', 'smoke', 'co', 'nh3', 'manual'], default: 'none' }),
      pre_alarm: setting('BOOL', null, 'A limit was exceeded at the previous detection scan (persistence check).', { cap: 'lifesupport', default: false }),
      quiet_time: setting('DURATION', 's', 'Time the readings have stayed below half their limits while in alarm.', { cap: 'lifesupport', default: 0, range: { recommended: [0, 600], limits: [0, 1e7] } }),
      responded: setting('BOOL', null, 'The zone response (ventilation stop) was executed for the present alarm.', { cap: 'lifesupport', default: false }),
      vent_stopped: setting('BOOL', null, 'Ventilation stop in force for this compartment; a rising edge reports E-FIR-1003; reset_zone clears it.', { cap: 'lifesupport', default: false }),
      manual: setting('BOOL', null, 'Manual alarm latched (call point or trigger); cleared by reset_zone.', { cap: 'lifesupport', default: false }),
      flame: obs('BOOL', null, 'Flame detector sees flaming combustion (zones: above 20 kW, open volumes: above 100 kW).'),
      ventilation: obs('GROUP<BND_CTL>', null, 'Ventilation openings of this compartment (zone HVAC damper; ring volumes their two gate ducts; Home Core its supply duct).'),
      isolation: obs('GROUP<BND_CTL>', null, 'Boundaries that isolate this compartment (zone door and damper; ring volumes every part of both gates).'),
      mist: obs('GROUP<FIR_MIST>', null, 'Fixed water-mist system of this compartment (empty where none is installed).'),
      gates: obs('GROUP<BND_CTL>', null, 'Gate arches bounding this ring volume (empty for rooms).'),
      release: obs('GROUP<BND_CTL>', null, 'Boundaries reset_zone returns to auto: the ventilation openings and a zone door.'),
      isolated: obs('BOOL', null, 'Every boundary of the isolation group reports sealed.'),
      ALARM: { kind: 'event', params: { kind: par('ENUM', true, 'smoke, co, nh3 or manual.', { values: ['smoke', 'co', 'nh3', 'manual'] }) }, doc: 'The alarm latched.' },
      CONFIRMED: { kind: 'event', params: {}, doc: 'The second criterion confirmed the alarm.' },
      CLEAR: { kind: 'event', params: {}, doc: 'The alarm cleared (readings quiet for the clear time, no manual latch).' },
    }, ['FIRE-SAFETY §2']);
    iface('FIR_CTL', 'Fire response controller interface', 'Fire detection panel: detection loop, zone responses as normal controllers (ventilation stop, water mist auto discharge, optional gate closing), manual trigger. Own battery (24 h) with a charger on bus s1.', {
      alarms: obs('INT', null, 'Compartments in alarm.'),
      zones_in_alarm: obs('TEXT', null, 'Compartment ids in alarm.'),
      battery: obs('FRACTION', '%', 'Panel battery charge.'),
      supply: obs('BOOL', null, 'Charger supplied.'),
      vent_stop: setting('BOOL', null, 'Close the ventilation openings of a compartment on its alarm (ISS response step 2).', { cap: 'lifesupport', default: true }),
      mist_auto: setting('BOOL', null, 'Allow automatic water-mist discharge on a confirmed fire (each system also has its own mode).', { cap: 'lifesupport', default: true }),
      auto_close_gates: setting('BOOL', null, 'Close both bounding gates (membranes, leaves, ducts) of a ring volume on a confirmed fire. Off by default: the gates are pressure barriers first.', { cap: 'lifesupport', default: false }),
      confirm: setting('ENUM', null, 'two_signal (smoke plus flame, heat or CO) or smoke_only.', { cap: 'lifesupport', values: ['two_signal', 'smoke_only'], default: 'two_signal' }),
      smoke_limit: NUMS('1/m', 'Smoke alarm limit (optical density per metre).', 0.01, [0.005, 0.05], { cap: 'lifesupport' }),
      co_limit: NUMS('ppm', 'CO alarm limit.', 50, [20, 100], { cap: 'lifesupport' }),
      nh3_limit: NUMS('ppm', 'NH3 alarm limit.', 25, [10, 50], { cap: 'lifesupport' }),
      isolate_zone: op({ zone: par('ENUM', true, 'Compartment to isolate (zone door and damper; ring volumes: both gates).', { values: ZK }) }, 'OP<ISOLATION>', 'Close every boundary of the compartment (pressure gates as smoke barriers).', { cap: 'lifesupport', completion: 'done when every part reports sealed', errors: ['E-FIR-1009'], refs: ['FIRE-SAFETY §2'] }),
      reset_zone: op({ zone: par('ENUM', true, 'Compartment to return to normal ventilation.', { values: ZK }) }, 'OP<RESET>', 'Release the ventilation stop and return closed zone boundaries to auto. Opening a smoky zone moves its smoke into the parent volume.', { cap: 'lifesupport', completion: 'done at once (boundaries then move)', refs: ['FIRE-SAFETY §2'] }),
      trigger: op({ zone: par('ENUM', true, 'Compartment to alarm.', { values: ZK }) }, 'OP<ALARM>', 'Manual fire alarm: runs the zone response and confirms it.', { cap: ['routine', 'lifesupport'], completion: 'done when the panel latched the alarm', refs: ['FIRE-SAFETY §2'] }),
    }, ['FIRE-SAFETY §2']);
    iface('FIR_MIST', 'Water-mist system interface', 'Fixed high-pressure water mist for one zone (machine halls, data halls, galley): pump skid on the zone sector bus, supply from the reserve water tank, 0.25 L/min per m2 of floor.', {
      mode: setting('ENUM', null, 'auto (discharge on a confirmed fire, stop after the soak time without flame or heat), manual (only discharge()), off.', { cap: 'lifesupport', values: ['auto', 'manual', 'off'], default: 'auto' }),
      soak_time: setting('DURATION', 's', 'Auto stop after this time without flame and with the gas below 40 degC.', { cap: 'lifesupport', default: 600, range: { recommended: [300, 1800], limits: [30, 86400] } }),
      discharging: obs('BOOL', null, 'Water is flowing.'),
      flow: obs('FLOW', 'L/s', 'Delivered flow.'),
      water_used: obs('VOLUME', 'L', 'Water discharged since installation reset.'),
      supply: obs('VOLUME', 'L', 'Reserve tank level.'),
      auto_started: setting('BOOL', null, 'The present discharge was started automatically by the fire response (the soak-time stop applies only to it).', { cap: 'lifesupport', default: false }),
      quiet_time: setting('DURATION', 's', 'Time without flame and with the zone gas below 40 degC during an automatic discharge (fire_detection program).', { cap: 'lifesupport', default: 0, range: { recommended: [0, 1800], limits: [0, 1e7] } }),
      flame: obs('BOOL', null, 'Zone flame detector sees flaming or smouldering combustion.'),
      gas_temperature: obs('TEMPERATURE', 'degC', 'Zone gas temperature (hot upper layer where one forms).'),
      discharge: op({}, 'OP<MIST>', 'Start a discharge now.', { cap: 'lifesupport', completion: 'done when water flows; failed without pump supply or water', errors: ['E-FIR-1005'], refs: ['FIRE-SAFETY §3'] }),
      stop: op({}, 'OP<MIST>', 'Stop the discharge.', { cap: 'lifesupport', completion: 'done at once' }),
    }, ['FIRE-SAFETY §3']);
    iface('THM_NH3', 'Ammonia line interface', 'Double-walled pressurised run of an ammonia heat-rejection loop (loops A, C, D) in its lower-hull pipeway: annulus monitor, motorised isolation valves, mechanical relief outboard.', {
      pressure: obs('PRESSURE', 'kPa', 'Line pressure (ammonia saturation pressure at the loop temperature, accumulator minimum 8 bar).'),
      temperature: obs('TEMPERATURE', 'degC', 'Line temperature (loop outlet).'),
      inventory: obs('MASS', 'kg', 'Ammonia inventory behind the line (whole loop while the valves are open).'),
      annulus_pressure: obs('PRESSURE', 'kPa', 'Annulus pressure (100 kPa nitrogen blanket when both walls are sound).'),
      leak_detect: obs('BOOL', null, 'Annulus departs more than 50 kPa from its blanket pressure.'),
      isolated: obs('BOOL', null, 'Isolation valves closed.'),
      relief: obs('BOOL', null, 'Relief valve venting outboard.'),
      // Note: C12-PLANT-A: auto_isolate is a register read by the installed nh3_protection program; isolate_request is the valve drive primitive.
      auto_isolate: setting('ENUM', null, 'Protection mode read by the nh3_protection program: release (close the valves when the pipeway NH3 monitor latches an ammonia alarm), annulus (also on an annulus leak), off.', { cap: 'thermal', values: ['release', 'annulus', 'off'], default: 'release' }),
      isolate_request: setting('BOOL', null, 'Valve drive command: TRUE drives the isolation valves closed (10 %/s while powered), FALSE open. Written by nh3_protection, isolate and restore.', { cap: 'thermal', default: false }),
      isolate: op({}, 'OP<VALVE>', 'Close the isolation valves. The loop loses its radiator path.', { cap: 'thermal', completion: 'done when the valves report closed', errors: ['E-TOX-1104'], refs: ['THERM-NH3 §3'] }),
      restore: op({}, 'OP<VALVE>', 'Reopen the isolation valves (a leak through both walls resumes).', { cap: 'thermal', completion: 'done when the valves report open', refs: ['THERM-NH3 §3'] }),
    }, ['THERM-NH3 §2', 'THERM-NH3 §3']);
    iface('GAS_LINE', 'Gas line interface', 'Oxygen distribution line with an upstream isolation valve and pressure-decay monitoring.', {
      flow: obs('NUM', 'kg/s', 'Oxygen escaping from the line (leak estimate from pressure decay).'),
      pressure: obs('PRESSURE', 'kPa', 'Line pressure.'),
      leak_detect: obs('BOOL', null, 'Pressure decay indicates a leak.'),
      valve: setting('ENUM', null, 'Upstream isolation valve.', { cap: 'lifesupport', values: ['open', 'closed'], default: 'open' }),
    }, ['ECLSS-SERVICE §4', 'FIRE-SAFETY §4']);
    iface('CRW_MASK', 'Breathing mask telemetry interface', 'Telemetry of the breathing mask worn by the crew member (portable breathing apparatus or fire filter respirator), relayed by the personal radio to the core network.', {
      worn: obs('BOOL', null, 'A mask is on and sealed.'),
      kind: obs('ENUM', null, 'pba (portable breathing apparatus, own oxygen supply), ffr (fire filter respirator, filters smoke, CO and NH3 only) or none.', { values: ['pba', 'ffr', 'none'] }),
      remaining: obs('DURATION', 's', 'Breathing time left in the mask worn (PBA oxygen or FFR filter).'),
    }, ['FIRE-SAFETY §4']);
    iface('ATM_STORE', 'Gas store interface', 'Makeup gas or carbon-bank store.', {
      inventory: obs('MASS', 'kg', 'Stored mass.'),
      level: obs('FRACTION', '%', 'Fraction of capacity.'),
    }, ['ECLSS-SERVICE §4']);
    iface('BND_CTL', 'Boundary control interface', 'Door leaf, membrane cassette, ventilation damper, hatch, airlock or gate aggregate. Closing pedestrian leaves alone does not seal an arch whose membrane is stowed.', {
      position: obs('FRACTION', '%', 'Open fraction (0 closed).'),
      sealed: obs('BOOL', null, 'Closed and seal holding.'),
      blocked: obs('BOOL', null, 'Drive stalled, jammed or unpowered.'),
      dp: obs('PRESSURE', 'kPa', 'Pressure difference across the boundary (side A minus side B).'),
      mode: setting('ENUM', null, 'auto (normal controller: presence / leak response), open, closed.', { cap: 'boundaries', values: ['auto', 'open', 'closed'], default: 'auto' }),
      dp_limit: setting('PRESSURE', 'kPa', 'Software interlock: refuse to open above this pressure difference.', { cap: 'boundaries', default: 2, protection: 'software', range: { recommended: [1, 3], limits: [0, 200] } }),
      interlock_enabled: setting('BOOL', null, 'Software pressure interlock enable. The drive force limit remains.', { cap: 'boundaries', default: true, protection: 'software' }),
      // Note: C12-PLANT-A: registers of the local boundary controller card read and written by the installed boundary programs; sensors of the leaf.
      hold: setting('BOOL', null, 'Hold closed: set by the leak-response or fire program on an auto boundary; writing mode clears it.', { cap: 'boundaries', default: false }),
      interlock_held: setting('BOOL', null, 'Set by the boundary program while its software interlock withholds an opening; each rising edge reports E-BND-0402.', { cap: 'boundaries', default: false, protection: 'software' }),
      override: setting('BOOL', null, 'Set by a vent or repressurisation program for its own valve or damper: the boundary program then ignores the ΔP interlock of this part.', { cap: 'boundaries', default: false, protection: 'software' }),
      presence: obs('BOOL', null, 'Presence sensor of a pedestrian leaf (a walker or robot within its detection range).'),
      dp_abs: obs('PRESSURE', 'kPa', 'Magnitude of the pressure difference across the boundary.'),
      conflict_open: obs('BOOL', null, 'Airlock part: the limit switch of a conflicting hatch or valve of the same lock reports not closed (inner: outer and vent; outer: inner and equalisation; vent: inner and equalisation; equalisation: outer and vent).'),
      stalled: obs('BOOL', null, 'Drive requested to move but not moving (force limit, jam, no supply).'),
      powered: obs('BOOL', null, 'Drive supply present.'),
      side_leak_rate: obs('NUM', 'kPa/min', 'The faster (more negative) pressure change of the two compartments this boundary separates, from their monitors.'),
      PRESENCE: { kind: 'event', params: { present: par('BOOL', true, 'TRUE when something entered the detection range, FALSE when the range is clear again.') }, doc: 'Presence sensor edge of a pedestrian leaf.' },
      // Note: C12-PLANT-A: card configuration and register-change notification of a boundary part (read by boundary_part / boundary_control).
      auto_policy: obs('ENUM', null, 'Card configuration of auto mode: presence (pedestrian leaf follows its sensor), open (membrane, damper), closed (pressure-step lock, hull vent valve), sequencer (airlock part), aggregate (gate arch or airlock: see its parts).', { values: ['presence', 'open', 'closed', 'sequencer', 'aggregate'] }),
      dp_interlock: obs('BOOL', null, 'The ΔP criterion of the software interlock applies (FALSE on valves made to open against pressure).'),
      CHANGED: { kind: 'event', params: {}, doc: 'A register of the boundary card changed (mode, hold, override, interlock enable or ΔP limit).' },
      DP_OK: { kind: 'event', params: {}, doc: 'While an opening is withheld, the ΔP switch reports the pressure difference back within dp_limit and no conflicting airlock part is open.' },
      open: op({}, 'OP<BOUNDARY>', 'Open (airlocks: cycle for passage).', { cap: 'boundaries', completion: 'done when fully open; failed when stalled or refused', errors: ['E-BND-0401', 'E-BND-0402', 'E-BND-0403', 'E-BND-0405'] }),
      close: op({}, 'OP<BOUNDARY>', 'Close.', { cap: 'boundaries', completion: 'done when closed (and sealed where applicable)', errors: ['E-BND-0401', 'E-BND-0403', 'E-BND-0404', 'E-BND-0405'] }),
    }, ['BOUNDARY-SERVICE §3']);
    // Note: G16: observation-only interface of a gate's emergency release unit (battery, cycles, state); it has no setting or call, so no program can disable or fake the release.
    iface('GATE_REL', 'Gate emergency release interface', 'Battery-backed emergency release of one pedestrian gate leaf: a pushbutton on each face drives the leaf open from its own battery, independent of the gate circuit breaker, bus and programs, and holds it open for a bounded time. Observations only.', {
      charge: obs('FRACTION', '%', 'Battery state of charge.'),
      cycles: obs('INT', null, 'Complete open/close cycles left in the battery.'),
      state: obs('ENUM', null, 'ready, charging (recharging from the gate circuit), released (cycle running) or depleted (no complete cycle left).', { values: ['ready', 'charging', 'released', 'depleted'] }),
      last_release: obs('TEXT', null, 'Last release attempt: time, face and result or refusal reason.'),
      hold_left: obs('DURATION', 's', 'Seconds the leaf is still held open by a release (0 when none).'),
    }, ['BOUNDARY-SERVICE §3']);
    iface('WTR_CTL', 'Water plant control interface', 'Water plant controller: irrigation, misting schedule, tank transfers.', {
      level: obs('VOLUME', 'L', 'Garden reservoir level.'),
      flow: obs('FLOW', 'L/s', 'Irrigation delivery.'),
      losses: obs('VOLUME', 'L', 'Water lost from the closed loop since installation reset (brine, vapour in leaked air, overflow).'),
      soil_moisture: obs('FRACTION', '%', 'Garden root-zone moisture used by the auto irrigation trim.'),
      irrigation_rate: setting('FLOW', 'L/s', 'Base drip irrigation rate (auto mode trims it by soil moisture).', { cap: 'water', default: 26, range: { recommended: [18, 40], limits: [0, 80] } }),
      misting_schedule: setting('ENUM', null, 'Misting mast schedule.', { cap: 'water', values: ['standard', 'dawn', 'continuous', 'off'], default: 'standard' }),
      // Note: PLOT: fountain recirculation schedule (on, off, evening 17:30–20:00, dawn 05:00–07:00 ship time).
      fountain_schedule: setting('ENUM', null, 'Fountain recirculation schedule.', { cap: 'water', values: ['on', 'off', 'evening', 'dawn'], default: 'on' }),
      irrigation_mode: setting('ENUM', null, 'auto (soil-moisture trim), manual (fixed rate), off.', { cap: 'water', values: ['auto', 'manual', 'off'], default: 'auto' }),
      transfer: op({ from: par('WTR_TANK', true, 'Source tank ID.'), to: par('WTR_TANK', true, 'Destination tank ID.'), volume: par('VOLUME', true, 'Volume to move.', { unit: 'L' }) }, 'OP<TRANSFER>', 'Move water between tanks with the transfer pump (5 L/s). Entry point of the installed water_transfer program.', { cap: 'water', completion: 'done when the volume is delivered; failed when the source empties, the destination fills or the pump stops', errors: ['E-WTR-0502'] }),
      transfer_delivered: obs('VOLUME', 'L', 'Transfer pump flow totaliser (volume pumped through the manifold since installation).'),
    }, ['WATER-SERVICE §3']);
    iface('WTR_TANK', 'Water tank interface', 'Tank with level sensor and its two valves on the transfer manifold.', {
      level: obs('VOLUME', 'L', 'Contained volume.'),
      fill: obs('FRACTION', '%', 'Fraction of capacity.'),
      // Note: C12-PLANT-A: transfer-manifold valves of the tank (primitives driven by the installed water_transfer program).
      suction_request: FR('Transfer-manifold suction valve of this tank (feeds the transfer pump).', 0, [0, 100], {}),
      fill_request: FR('Transfer-manifold fill valve of this tank (receives from the transfer pump).', 0, [0, 100], {}),
      suction_position: obs('FRACTION', '%', 'Suction valve stem position.'),
      fill_position: obs('FRACTION', '%', 'Fill valve stem position.'),
    }, ['WATER-SERVICE §3']);
    iface('WTR_VLV', 'Water valve interface', 'Misting mast valve or treatment unit.', {
      enabled: setting('BOOL', null, 'Valve/unit enabled.', { cap: 'water', default: true }),
      flow: obs('FLOW', 'L/s', 'Delivered flow.'),
    }, ['WATER-SERVICE §3']);
    iface('LGT_CTL', 'Lighting control interface', 'Area lighting controller with schedule.', {
      level: FR('Luminaire output level at full schedule demand.', 100, [40, 100], { cap: 'lighting' }),
      schedule: setting('ENUM', null, 'ship_day: daylight make-up and night level; always; night_only; crop_16h; crop_12h; off.', { cap: 'lighting', values: ['ship_day', 'always', 'night_only', 'crop_16h', 'crop_12h', 'off'], default: 'ship_day' }),
      illuminance: obs('ILLUMINANCE', 'lx', 'Measured illuminance (natural + artificial) at the reference sensor.'),
      power: obs('POWER', 'kW', 'Luminaire power.'),
    }, ['POWER-SERVICE §3', 'GARDEN-CARE §2']);
    iface('OPT_CTL', 'Motorised optics interface', 'Motorised mirror or debris shutter. Fixed louvers have no drive and do not implement this interface.', {
      mode: setting('ENUM', null, 'track/schedule (normal), open, park/edge_on, deploy (shutters).', { cap: 'lighting', values: ['schedule', 'open', 'park', 'deploy'], default: 'schedule' }),
      delivered: obs('FRACTION', '%', 'Fraction of available sunlight delivered (mirrors) or covered fraction (shutters).'),
      pointing_error: obs('ANGLE', 'deg', 'Attitude error.'),
      condition: obs('FRACTION', '%', 'Optical/mechanical condition.'),
    }, ['GARDEN-CARE §2']);
    iface('OPT_FIXED', 'Fixed optics record', 'Passive structure (no actuator).', { condition: obs('FRACTION', '%', 'Surveyed condition.') }, []);
    iface('RAD_MON', 'Radiation monitor interface', 'Area dose-rate monitor. Its detector under-responds to heavy-ion GCR (~80 %) and saturates at 10 mSv/h.', {
      dose_rate: obs('DOSE_RATE', 'uSv/h', 'Measured dose rate (detector response).'),
      accumulated: obs('DOSE', 'mSv', 'Accumulated measured dose since installation reset.'),
      alarm: obs('BOOL', null, 'Measured rate above alarm_threshold.'),
      alarm_threshold: setting('DOSE_RATE', 'uSv/h', 'Alarm threshold (terminal indication only).', { cap: 'radiation', default: 100, range: { recommended: [50, 500], limits: [1, 100000] } }),
    }, ['RAD-REFUGE §2']);
    iface('RAD_REF', 'Refuge control interface', 'Home Core (Haven A) refuge services: shield door, local air, lighting.', {
      mode: setting('ENUM', null, 'normal or shelter (close shield door, local air on backup ECLSS, lights on).', { cap: ['radiation', 'lifesupport'], values: ['normal', 'shelter'], default: 'normal' }),
      sealed: obs('BOOL', null, 'Shield door closed.'),
      dose_rate: obs('DOSE_RATE', 'uSv/h', 'Refuge dose rate (monitor estimate).'),
    }, ['RAD-REFUGE §2']);
    iface('HAB_CTL', 'Habitat utility interface', 'Galley, hygiene, laundry and cabin climate equipment. Idle equipment draws standby power only; nothing runs for absent occupants.', {
      mode: setting('ENUM', null, 'off, standby or on.', { cap: 'lifesupport', values: ['off', 'standby', 'on'], default: 'standby' }),
      power: obs('POWER', 'kW', 'Electrical demand.'),
      water_use: obs('FLOW', 'L/s', 'Potable water drawn.'),
    }, ['WATER-SERVICE §3']);
    iface('GRD_CTL', 'Garden care interface', 'Biosphere monitoring and care routines (garden and crop bays).', {
      health: obs('FRACTION', '%', 'Aggregate plant health index.'),
      soil_moisture: obs('FRACTION', '%', 'Root-zone moisture (volumetric, relative to field capacity).'),
      dli: obs('NUM', 'mol/m2/d', 'Daily light integral (rolling 24 h).'),
      stress: obs('TEXT', null, 'Dominant stress factor (none, light, water, air, temperature, care).'),
      care_routine: setting('ENUM', null, 'Care robots routine.', { cap: 'garden', values: ['standard', 'reduced', 'off'], default: 'standard' }),
    }, ['GARDEN-CARE §2']);
    definePrimitives();
    definePrimitivesA();
  }
  // Note: C12-PLANT-A: primitives of boundaries, ventilation and air revitalization (§12.2); VLV_DRV/PUMP_DRV come from definePrimitives.
  function definePrimitivesA() {
    const once = (code, ...a) => (ops.catalog.get(code, 1) ? null : iface(code, ...a));
    // Note: run command and state of the water processor (WPA), beside its WTR_VLV enable.
    once('WTR_PROC', 'Water processor primitive', 'Water processor (WPA) run command and state; it processes while commanded, enabled, supplied and fed.', {
      run_request: setting('BOOL', null, 'Run command (written by the water_treatment program).', { default: false }),
      processing: obs('BOOL', null, 'Processing grey water.'),
    }, ['WATER-SERVICE §3']);
    // Note: sequencer card of an airlock aggregate (lock gas state, card clock, result register of the airlock program).
    once('LCK_SEQ', 'Airlock sequencer card', 'Local sequencer card of an airlock: lock gas state, monotonic card clock and the result register the airlock program writes.', {
      lock_state: obs('ENUM', null, 'pressurised, vented, partial or cycling (from the lock gas and its sequencer).', { values: ['pressurised', 'vented', 'partial', 'cycling'] }),
      card_time: obs('DURATION', 's', 'Monotonic clock of the lock sequencer card.'),
      gas_dt: obs('NUM', 'K', 'Lock gas temperature minus cabin temperature.'),
      cycle_ok: setting('BOOL', null, 'Result register of the last sequence (written by the airlock program).', { cap: 'boundaries', default: true }),
    }, ['BOUNDARY-SERVICE §3']);
    once('BND_DRV', 'Boundary drive primitive', 'Motor of a door leaf, hatch, membrane cassette, damper or boundary valve. The drive moves towards motor_request at its travel speed while supplied and while its force exceeds the pressure load on the leaf (physical limit, not configurable); without supply it holds its position (spring brake).', {
      motor_request: FR('Requested position (0 closed … 100 open), written by the controlling boundary program.', 0, [0, 100], {}),
      position: obs('FRACTION', '%', 'Measured position.'),
    }, ['BOUNDARY-SERVICE §3']);
    once('SORB_DRV', 'CO2 removal assembly primitive', 'Regenerable sorbent-bed CO2 removal assembly with its blower. At full drive it captures its rated CO2 flow (ECLSS-A ring 0.25 kg/s, garden riser 0.5 kg/s, ECLSS-B 0.08 kg/s) into the carbon bank.', {
      drive_request: FR('Blower and bed-cycling drive.', 0, [0, 100], {}),
      capture_rate: obs('NUM', 'kg/h', 'CO2 captured into the carbon bank.'),
    }, ['ECLSS-SERVICE §4']);
    once('CHX_DRV', 'Condensing heat exchanger primitive', 'Condensing heat exchanger of a treatment unit: air drawn across a coil held near 7 degC by the unit chiller. Water above the coil saturation condenses and drains to the condensate tank (garden riser: the dew gutters).', {
      airflow_request: FR('Air bypass damper and blower: fraction of the design airflow drawn across the coil.', 0, [0, 100], {}),
      condensate_rate: obs('NUM', 'kg/h', 'Condensate produced.'),
      coil_temperature: obs('TEMPERATURE', 'degC', 'Coil surface temperature.'),
    }, ['ECLSS-SERVICE §4']);
  }
  // Note: C12-PLANT-E: physical primitive interfaces (§12.2); installed programs decide, these members only request actuator states or report sensors.
  function definePrimitives() {
    iface('PUMP_DRV', 'Pump drive primitive', 'Variable-frequency pump drive. drive_request is the single speed reference; the drive ramps towards it (5 s up, 12 s down) and holds the last reference when nobody writes it. The local stop latch (PUMP_CTL stop) and the supply still decide whether it turns.', {
      drive_request: FR('Speed reference written by the controlling program (or the local speed request).', 50, [30, 100], {}),
      running: obs('BOOL', null, 'Shaft turning above 5 % speed.'),
      actual_speed: obs('FRACTION', '%', 'Measured shaft speed.'),
      current: obs('CURRENT', 'A', 'Drive input current.'),
    }, ['THERM-SERVICE §6', 'WATER-SERVICE §3']);
    iface('VLV_DRV', 'Valve drive primitive', 'Motorised control valve. The actuator strokes towards position_request at its rated speed while supplied; unpowered it stays where it is.', {
      position_request: FR('Requested valve opening.', 50, [0, 100], {}),
      position: obs('FRACTION', '%', 'Measured valve opening (stem position).'),
    }, ['THERM-SERVICE §6', 'WATER-SERVICE §3']);
    iface('TEMP_SENSOR', 'Temperature sensor primitive', 'Resistance thermometer on a controller input card.', {
      value: obs('TEMPERATURE', 'degC', 'Measured temperature.'),
    }, ['THERM-SERVICE §6']);
    iface('FLOW_SENSOR', 'Flow sensor primitive', 'Flow meter on a controller input card.', {
      value: obs('FLOW', 'L/s', 'Measured volumetric flow.'),
    }, ['THERM-SERVICE §6']);
    iface('ILK_DRV', 'Supply interlock primitive', 'Contactor in the supply of the protected equipment of a loop. Opening it removes their power (a software protection when a program opens it); it stays in its last position until commanded.', {
      open_request: setting('BOOL', null, 'true opens the protected-equipment supply, false closes it.', { default: false, protection: 'software' }),
      open: obs('BOOL', null, 'Contactor open (protected equipment unpowered).'),
    }, ['THERM-SERVICE §6']);
    iface('SHED_CTR', 'Load-shedding contactor panel primitive', 'Priority contactor groups of the power management panel with its bus metering. Opening a group disconnects every load of that priority and lower (1 essential … 4 deferrable). Without shedding, a supply overload held for more than 2 s collapses the main bus (converter overload limit).', {
      shed_from: setting('INT', null, 'Lowest priority group opened: loads with priority ≥ shed_from are disconnected; 5 closes every group.', { default: 5, range: { recommended: [3, 5], limits: [1, 5] } }),
      state: obs('INT', null, 'Contactor groups actually open (priority ≥ state is disconnected; 5 = none).'),
      demand_p1: obs('POWER', 'kW', 'Connected demand of priority 1 loads (live circuits).'),
      demand_p2: obs('POWER', 'kW', 'Connected demand of priority 2 loads.'),
      demand_p3: obs('POWER', 'kW', 'Connected demand of priority 3 loads.'),
      demand_p4: obs('POWER', 'kW', 'Connected demand of priority 4 loads.'),
      supply_capacity: obs('POWER', 'kW', 'Photovoltaic output + running fuel-cell capacity + storage discharge capacity.'),
      pv_output: obs('POWER', 'kW', 'Photovoltaic output.'),
      storage_charge: obs('FRACTION', '%', 'Mean state of charge of the battery strings.'),
      irradiance: obs('FRACTION', '%', 'Sun on the reference cell relative to full sun (0 in eclipse).'),
    }, ['POWER-SERVICE §5']);
    iface('GEN_DRV', 'Generator start primitive', 'Start/stop input of a dispatchable source (fuel cell: 20 s start, 10 s run-down).', {
      run_request: setting('BOOL', null, 'true starts and keeps the source running.', { default: false }),
      running: obs('BOOL', null, 'Source delivering (above half its start ramp).'),
    }, ['POWER-SERVICE §5']);
    iface('LAMP_DRV', 'Luminaire dimmer primitive', 'Dimmer of an area lighting circuit with its daylight photocell.', {
      level_request: FR('Requested luminaire output.', 0, [0, 100], {}),
      level: obs('FRACTION', '%', 'Delivered luminaire output (0 without supply).'),
      daylight: obs('FRACTION', '%', 'Photocell: natural light delivered to the area relative to its full daylight design.'),
    }, ['POWER-SERVICE §3', 'GARDEN-CARE §2']);
    iface('OPT_DRV', 'Optics drive primitive', 'Slew drive of a motorised mirror or debris shutter (mirrors 600 s, shutters 120 s full travel).', {
      position_request: FR('Requested position: mirrors 0 edge-on … 100 fully open; shutters 0 stowed … 100 deployed.', 0, [0, 100], {}),
      position: obs('FRACTION', '%', 'Measured position.'),
    }, ['GARDEN-CARE §2']);
    iface('FAN_DRV', 'Fan drive primitive', 'Variable-speed fan drive; ramps to speed_request in 10 s while supplied, holds the last request.', {
      speed_request: FR('Requested fan speed.', 100, [50, 100], {}),
      running: obs('BOOL', null, 'Fan turning above 5 % speed.'),
      actual_speed: obs('FRACTION', '%', 'Measured fan speed.'),
    }, ['GARDEN-CARE §2', 'ECLSS-SERVICE §4']);
    iface('BRK_CTL', 'Breaker drive primitive', 'Closing spring and shunt trip of a motor-operated breaker. The trip unit (fault current, time-overcurrent) is mechanical protection and acts regardless.', {
      close: op({}, 'OP<BREAKER>', 'Close (charged spring, ~0.5 s).', { cap: 'power', completion: 'done when closed and holding; failed if it re-trips on a persisting fault', errors: ['E-PWR-0102'], refs: ['POWER-SERVICE §3'] }),
      open: op({}, 'OP<BREAKER>', 'Open with the shunt trip.', { cap: 'power', completion: 'done when open' }),
      trip_state: obs('ENUM', null, 'closed, open (commanded) or tripped (by the trip unit).', { values: ['closed', 'open', 'tripped'] }),
    }, ['POWER-SERVICE §3']);
    iface('CLK_SENSOR', 'Controller clock primitive', 'Real-time clock of a controller, synchronised to ship time.', {
      ship_hour: obs('NUM', 'h', 'Ship time of day in hours (0 ≤ h < 24).'),
      ship_day: obs('INT', null, 'Ship day number.'),
    }, ['CTRL-LINK §4.2']);
  }

  // ================================================================ generic device registration
  function memberDecl(codes, name) {
    for (const c of codes) { const m = ops.catalog.member(c, 1, name); if (m) return m; }
    return null;
  }
  const DIMS = ops.DIMS;
  function wrapVal(m, v) {
    if (v === null || v === undefined) return null;
    if (m && DIMS[m.type] && typeof v === 'number') return ops.qty(m.type, v, m.unit || DIMS[m.type].base);
    return v;
  }
  function numIn(m, value) {
    if (ops.isQty(value)) { if (m && DIMS[m.type] && value.q !== m.type) return NaN; return ops.qtyIn(value, m && m.unit ? m.unit : undefined); }
    if (typeof value === 'number') return value;
    if (typeof value === 'string' && m && DIMS[m.type]) { const q = ops.qtyParse(value, m.type); return q ? ops.qtyIn(q, m.unit) : NaN; }
    return NaN;
  }
  const refId = (x) => (typeof x === 'string' ? x : x && typeof x === 'object' ? x.id || null : null);
  function netNode(sector) { return sector === 'garden' ? 'net.garden' : Number.isInteger(sector) ? 'net.sector.' + (sector + 1) : null; }
  // Note: E-025: network edge of one registered device to its sector switch; lateInit links the devices known by then, addDev links every later one (circuits created by other modules' attach calls).
  let NET_LINKED = false;
  function linkNet(id, d) {
    if (d.noNet) return;
    const svcNet = !!(ops.services && typeof ops.services.addNetCtl === 'function');
    // Note: with SERVICES present the host uplinks are its switchable NET_CTL cables (lateInit), not plain edges.
    if (svcNet && HOSTS[id]) return;
    const node = netNode(d.sector);
    if (!node) return;
    // Note: G9: a controller reaches its sector switch through every replaceable link slot that declares it (B: main and backup in the sector 4 exterior conduit, DW-0317-04; A, C, D: one primary link each); either link of B keeps it reachable.
    const links = Object.entries((ops.services && ops.services.SLOTS) || {}).filter(([, s]) => s.controller === id);
    if (links.length) links.forEach(([sid], i) => ops.net.edge(Object.assign({ a: id, b: node, via: [sid] }, i ? { id: id + '~' + node + '~' + sid.replace(/^.*_/, '') } : {})));
    else ops.net.edge({ a: id, b: node });
  }

  // Note: d = {label, code, sector, area, room, subsystem, host, exposure, exposureInfo, groups, power: {bus, circuit, kW, priority, rideMs, heatLoop}, obs: {name: fn}, settings: {name: {get, set}}, calls: {name: fn(args, op, ctx)}, alive, sensorAlive, damage(hit) → text, inspect, noNet}.
  function addDev(id, d) {
    const codes = [].concat(d.code);
    const def = Object.assign({ id, codes, obs: {}, settings: {}, calls: {} }, d);
    REG.set(id, def);
    if (NET_LINKED) linkNet(id, def);
    if (d.power) def.load = attachLoad(id, d.power);
    const alive = () => { try { return def.alive ? !!def.alive() : true; } catch (e) { return false; } };
    def.aliveFn = alive;
    // Note: FINAL-INT: per-field member declaration and sample key, valid until the catalogue changes.
    const rc = new Map();
    const impl = {
      alive,
      read(field) {
        let r = rc.get(field);
        if (r === undefined || r.gen !== ops.catalog.gen) { r = { m: memberDecl(codes, field), k: id + '.' + field, gen: ops.catalog.gen }; if (rc.size < 256) rc.set(field, r); }
        const m = r.m;
        let fn = def.obs[field];
        if (!fn && def.settings[field]) fn = def.settings[field].get;
        if (!fn) return null;
        const k = r.k;
        const sensorOk = def.sensorAlive ? def.sensorAlive() : alive();
        if (!sensorOk) { const last = S.samples[k]; return last ? Object.assign({}, last, { quality: 'stale' }) : ops.sample(null, id, 'none', -Infinity); }
        let v = fn(), q = 'good', note, sampleT;
        if (v && typeof v === 'object' && '__v' in v) { q = v.q || 'good'; note = v.note; sampleT = v.t; v = v.__v; }
        // Note: an observation derived from another sensor carries that sample's own time (obs result field t).
        const s = ops.sample(wrapVal(m, v), id, q, sampleT !== undefined ? sampleT : ops.clock.t, note);
        S.samples[k] = s;
        return s;
      },
      set(name, value, o) {
        const st = def.settings[name];
        const m = memberDecl(codes, name);
        if (!st || !st.set) { ops.op.update(o, { status: 'rejected', error: { code: 'R-DEV-0009', detail: name + ' has no endpoint' } }); return; }
        let v = value;
        if (m && DIMS[m.type]) {
          v = numIn(m, value);
          if (!Number.isFinite(v)) { ops.op.update(o, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'value is not a ' + m.type + ' quantity' } }); return; }
          const lim = m.range && m.range.limits;
          if (lim && (v < lim[0] || v > lim[1])) { ops.op.update(o, { status: 'rejected', error: { code: 'R-DEV-0009', detail: `${name} ${ops.fmtNum(v)} ${m.unit || ''} outside representation limits ${lim[0]}..${lim[1]}` } }); return; }
        } else if (m && m.type === 'ENUM') {
          if (!m.values.includes(value)) { ops.op.update(o, { status: 'rejected', error: { code: 'R-DEV-0009', detail: `${value} is not one of ${m.values.join(', ')}` } }); return; }
        } else if (m && m.type === 'BOOL') {
          v = value === true || value === 'true' || value === 'TRUE' || value === 1;
        } else if (m && m.type === 'INT') {
          v = Math.round(numIn(null, typeof value === 'string' ? parseFloat(value) : value));
          const lim = m.range && m.range.limits;
          if (!Number.isFinite(v) || (lim && (v < lim[0] || v > lim[1]))) { ops.op.update(o, { status: 'rejected', error: { code: 'R-DEV-0009', detail: name + ' value out of range' } }); return; }
        }
        const r = st.set(v, o);
        if (r && r.error) ops.op.update(o, { status: 'rejected', error: r.error, note: r.error.detail });
        else if (r !== 'pending') ops.op.update(o, { status: 'done', result: value, note: (r && r.note) || 'accepted by ' + id });
      },
      call(member, args, o, ctx) {
        const fn = def.calls[member];
        if (!fn) { ops.op.update(o, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'no endpoint for ' + member } }); return; }
        fn(args || {}, o, ctx || {});
      },
      damage(hit, info) { return applyDamage(id, hit, info); },
      inspect() { return def.inspect ? def.inspect() : null; },
    };
    const location = { area: d.area || null, room: d.room || null, sector: d.sector, exposure: d.exposure ? [].concat(d.exposure) : [] };
    ops.equip.add({ id, label: d.label || id, kind: d.kind || 'device', location, exposure: d.exposureInfo || undefined, interfaces: codes.map((c) => ({ code: c, version: 1 })), groups: d.groups || [], subsystem: d.subsystem || null, host: d.host || null, docTerminal: d.docTerminal || undefined, impl, state: {} });
    return def;
  }
  // Note: an op that completes (or fails) later is advanced by JOBS[kind] in the actuate phase; job state is persisted in S.jobs.
  const JOBS = {};
  function startJob(o, kind, data) {
    ops.op.update(o, { status: 'running', note: 'accepted' });
    S.jobs[o.id] = Object.assign({ op: o.id, kind, t0: ops.clock.t }, data || {});
  }
  function endJob(j, patch) {
    const o = ops.op.get(j.op);
    if (o) ops.op.update(o, patch);
    delete S.jobs[j.op];
  }
  const fail = (o, code, detail) => ops.op.update(o, { status: 'failed', error: { code, detail }, note: detail });
  const reject = (o, code, detail) => ops.op.update(o, { status: 'rejected', error: { code, detail }, note: detail });

  // ================================================================ sun, orbit, radiation environment feeds (FLIGHT, with fallbacks)
  const ORBIT_FALLBACK = { period: 27360, ecl: 3000, first: 5400 };
  function flightState() {
    const F = ops.flight;
    if (F && typeof F.state === 'function') { try { return F.state(); } catch (e) { return null; } }
    return null;
  }
  // Note: fraction of full sunlight on the station (0 in umbra).
  function sunFrac() {
    const st = flightState();
    if (st) {
      if (Number.isFinite(st.sunFrac)) return sat(st.sunFrac);
      if (typeof st.inEclipse === 'boolean') return st.inEclipse ? 0 : 1;
    }
    if (H.env && Number.isFinite(H.env.sunVis) && !H.ops.headless && H.app && H.app.started && !ops.flight) return sat(H.env.sunVis);
    const O = ORBIT_FALLBACK, ph = ((ops.clock.t - O.first) % O.period + O.period) % O.period;
    return ph < O.ecl ? 0 : 1;
  }
  function flux() {
    const E = ops.env;
    if (E && typeof E.flux === 'function') { try { const f = E.flux(); if (f) return { gcr: fin(f.gcr, 70), spe: fin(f.spe, 0) }; } catch (e) { /* Note: fall back to quiet GCR. */ } }
    return { gcr: 70, spe: 0 };
  }

  // ================================================================ POWER
  const BUSES = ['s1', 's2', 's3', 's4', 's5', 's6', 'garden', 'spokes'];
  const busId = (b) => (String(b).startsWith('power.bus.') ? String(b) : 'power.bus.' + b);
  const busKey = (b) => String(b).replace(/^power\.bus\./, '');
  const BUS_SECTOR = { s1: 0, s2: 1, s3: 2, s4: 3, s5: 4, s6: 5, garden: 'garden', spokes: 0 };
  const BUS_LOOP = { s1: 'c', s2: 'c', s3: 'c', s4: 'a', s5: 'c', s6: 'd', garden: 'd', spokes: 'd' };
  const TIE = { s1: ['s6', 's2'], s2: ['s1', 's3'], s3: ['s2', 's4'], s4: ['s3', 's5'], s5: ['s4', 's6'], s6: ['s5', 's1'], garden: ['spokes'], spokes: ['garden', 's1'] };
  const STORE_KWH = 6000, STORE_CHG = 1600, STORE_DIS = 4200, PV_KW = 2000, FC_KW = 2400, FC_KWH = 24000, V_NOM = 6000;
  const circuitId = (bus, name) => 'power.circuit.' + busKey(bus) + '.' + name;
  const breakerId = (bus, name) => 'power.cb.' + busKey(bus) + '.' + name;

  function ensureCircuit(bus, name) {
    const b = busKey(bus), cid = circuitId(b, name);
    if (!S.circuits[cid]) S.circuits[cid] = { bus: b, name, source: b, xfer: null };
    if (!ops.entity.has(cid)) ops.entity.add(cid, 'link', ['CIRCUIT'], { id: cid, alive: () => true });
    const cb = breakerId(b, name);
    if (!REG.has(cb)) addBreaker(cb, b, name);
    return cid;
  }
  function brk(id) { if (!S.breakers[id]) S.breakers[id] = { state: 'closed', trips: 0, fault: false, lastTrip: null, heat: 0 }; return S.breakers[id]; }
  // Note: feeder breaker of a circuit: its own breaker when fed from its normal bus, else the tie feeder of the source bus.
  function feederOf(cid) { const c = S.circuits[cid]; if (!c) return null; return c.source === c.bus ? breakerId(c.bus, c.name) : breakerId(c.source, 'tie'); }
  function busEnergised(b) { return !!(S.power.bus[busKey(b)] && S.power.bus[busKey(b)].on); }
  function circuitLive(cid) {
    const c = S.circuits[cid];
    if (!c || c.xfer) return false;
    if (S.cables[cid] && S.cables[cid].severed) return false;
    const f = feederOf(cid);
    return busEnergised(c.source) && brk(f).state === 'closed';
  }
  function attachLoad(id, o) {
    const b = busKey(o.bus || 's1');
    if (!BUSES.includes(b)) H.warn('power.attach ' + id + ': unknown bus ' + o.bus + ' (using s0)');
    const bus = BUSES.includes(b) ? b : 's1';
    const name = o.circuit || 'aux';
    const cid = ensureCircuit(bus, name);
    if (!S.loads[id]) S.loads[id] = { kW: fin(o.kW, 1), demand: fin(o.kW, 1), priority: clamp(Math.round(fin(o.priority, 3)), 1, 4), circuit: cid, powered: true, shed: false, rideMs: fin(o.rideMs, 1000) };
    else { S.loads[id].circuit = cid; }
    // Note: breaker rating contribution: explicit ratingKW, else 1.6 × peak (or nominal) kW.
    S.loads[id].rateKW = fin(o.ratingKW, 1.6 * fin(o.peakKW, fin(o.kW, 1)));
    const h = {
      id,
      powered: () => !!(S && S.loads[id] && S.loads[id].powered),
      setDemand: (kW) => { if (S && S.loads[id]) S.loads[id].demand = Math.max(0, fin(kW, 0)); },
      demand: () => (S && S.loads[id] ? S.loads[id].demand : 0),
      circuit: cid,
      heatLoop: o.heatLoop === undefined ? BUS_LOOP[bus] : o.heatLoop,
      onRestart: o.onRestart || null,
    };
    LOADS.set(id, h);
    return h;
  }
  function addBreaker(id, bus, name) {
    const sector = BUS_SECTOR[bus];
    addDev(id, {
      label: 'Breaker ' + bus + '/' + name, code: ['PWR_CB', 'BRK_CTL'], sector, subsystem: 'power', host: 'ctl.power', groups: ['power.breakers'], area: 'Switchgear & Storage',
      obs: { state: () => brk(id).state, trip_state: () => brk(id).state, trip_count: () => brk(id).trips, current: () => (S.power.cbKW[id] || 0) * 1000 / V_NOM },
      settings: { priority: { get: () => (S.circuits[circuitId(bus, name)] || {}).priority || 0, set: (v) => { const c = S.circuits[circuitId(bus, name)]; if (!c || name === 'main' || name === 'tie') return { error: { code: 'E-PWR-0104', detail: 'feeder breakers carry no circuit priority' } }; c.priority = v || 0; } } },
      calls: {
        close: (a, o) => startJob(o, 'cb_close', { id, dur: 0.5 }),
        open: (a, o) => { const b = brk(id); b.state = 'open'; ops.op.update(o, { status: 'done', note: id + ' opened' }); },
      },
      damage: (hit) => { if (hit.mechanism === 'short' || hit.mechanism === 'transient' || hit.kind === 'transient') { const r = powerFault(id, { kind: 'short', t: hit.t }); return r.effect; } return null; },
    });
  }
  // Note: A61/E-029: a breaker is self-fed when its opening cuts the supply of its own control path: the bus main feeder, or the circuit that carries a network switch or the breaker's host controller.
  const isNetSwitch = (id) => { const e = ops.equip.get(id); return !!e && e.kind === 'network'; };
  function selfFedBreakers() {
    const out = new Set();
    const hosts = new Set([...REG.values()].filter((d) => /^power\.cb\./.test(d.id)).map((d) => d.host));
    for (const [lid, l] of Object.entries(S.loads)) {
      const c = S.circuits[l.circuit];
      if (c && (isNetSwitch(lid) || hosts.has(lid))) { out.add(breakerId(c.bus, c.name)); out.add(breakerId(c.bus, 'main')); }
    }
    return out;
  }
  // Note: A61/E-029: the CLOSE and OPEN pushbuttons of a self-fed breaker are hardwired to it: no host, network path or panel supply is needed, and a native handler drives the breaker itself.
  function hardwireBreakers() {
    for (const cb of selfFedBreakers()) {
      const d = REG.get(cb);
      if (!d) continue;
      d.selfFed = true;
      for (const act of ['close', 'open']) {
        const cid = cb + '.' + act + '_button', c = ops.controls && ops.controls.get(cid);
        if (!c) continue;
        c.host = null;
        c.powered = () => true;
        ops.events.subscribe(cid, 'PRESSED', (ev) => { const r = ops.dispatch.call(cb, act, {}, { local: ev.origin.local || cid, by: ev.origin.by }); return r.ok ? r.op : r; }, { id: 'native.cb_local.' + cid, kind: 'native', order: 10 });
      }
    }
  }
  JOBS.cb_close = (j) => {
    if (ops.clock.t - j.t0 < j.dur) return;
    const b = brk(j.id);
    const cid = circuitOfBreaker(j.id);
    const fault = cid && ((S.cables[cid] && S.cables[cid].fault) || b.fault);
    if (fault) { tripBreaker(j.id, 'fault current on close'); raiseOnce('retrip:' + j.id + ':' + b.trips, 'E-PWR-0102', j.id, 'closed at ' + ops.clock.fmt() + ', tripped instantaneously'); endJob(j, { status: 'failed', error: { code: 'E-PWR-0102', detail: 'breaker re-tripped on close' } }); return; }
    b.state = 'closed';
    clearLatch('trip:' + j.id);
    endJob(j, { status: 'done', note: j.id + ' closed' });
  };
  function circuitOfBreaker(id) {
    const m = /^power\.cb\.([a-z0-9]+)\.(.+)$/.exec(id);
    if (!m) return null;
    if (m[2] === 'tie') { for (const [cid, c] of Object.entries(S.circuits)) if (c.source === m[1] && c.bus !== m[1]) return cid; return null; }
    return circuitId(m[1], m[2]);
  }
  function tripBreaker(id, why) {
    const b = brk(id);
    if (b.state === 'closed') { b.state = 'tripped'; b.trips++; b.lastTrip = ops.clock.t; raiseOnce('trip:' + id, 'E-PWR-0101', id, why || 'trip'); return true; }
    return false;
  }
  // Note: fault on a breaker or conductor: the breaker clears it (trip) and the source bus sees a voltage dip for the clearing time; loads without enough ride-through restart.
  function powerFault(id, info) {
    info = info || {};
    let cb = id, cid = null;
    if (/^power\.cable\./.test(id)) { cid = CABLE_CIRCUIT[id]; cb = cid ? feederOf(cid) : null; }
    else if (/^power\.circuit\./.test(id)) { cid = id; cb = feederOf(cid); }
    else if (S.loads[id] && !/^power\.cb\./.test(id)) { cid = S.loads[id].circuit; cb = feederOf(cid); } // Note: FIX-F7: a faulted load is cleared by its circuit's feeder breaker.
    else cid = circuitOfBreaker(id);
    if (!cb || !REG.has(cb)) return { effect: 'no protected circuit for ' + id };
    const c = cid && S.circuits[cid];
    const src = c ? c.source : (/^power\.cb\.([a-z0-9]+)\./.exec(cb) || [])[1];
    if (info.persistent && cid) { S.cables[cid] = S.cables[cid] || {}; S.cables[cid].fault = true; }
    const tripped = tripBreaker(cb, 'fault current (' + (info.kind || 'short') + ')');
    const out = [];
    if (tripped) out.push(cb + ' tripped');
    if (tripped && src) out.push(...busDip(src, 60));
    // Note: HAZ-SIM: the arc may ignite insulation where the fault is, if that place holds air (fire-caused faults do not re-ignite their own fire).
    if (!info.fromFire && S.fire) { const f = electricalIgnition(id, info); if (f) out.push('ignition in ' + COMPS[CIDX[f.compartment]].label + ' (' + f.id + ')'); }
    return { effect: out.join('; ') || cb + ' already open' };
  }
  // Note: every load on the bus whose supply ride-through is shorter than the dip restarts (its onRestart handler runs).
  function busDip(bus, ms) {
    const out = [];
    for (const [id, h] of LOADS) {
      const L = S.loads[id];
      if (!L || !L.powered) continue;
      const c = S.circuits[L.circuit];
      if (!c || c.source !== busKey(bus)) continue;
      if (L.rideMs < ms && h.onRestart) { try { h.onRestart(ms); out.push(id + ' restarted'); } catch (e) { H.error('plant restart ' + id, e); } }
    }
    return out;
  }
  // Note: cached load list (rebuilt when loads are attached or the state is replaced).
  let loadList = null;
  function loadsArr() {
    if (loadList && loadList.n === LOADS.size && loadList.S === S && loadList.tr === THERM.rev) return loadList.a;
    const a = [];
    // Note: FINAL-INT: T is the load's thermal attachment (or undefined), refreshed whenever an attachment changes.
    for (const [id, h] of LOADS) if (S.loads[id]) a.push({ id, h, L: S.loads[id], T: THERM.get(id) });
    loadList = { n: LOADS.size, S, a, tr: THERM.rev };
    return a;
  }
  // Note: FINAL-INT: reused per-circuit records for powerTick, valid for the tick whose stamp they carry.
  const CIRC = new Map();
  let circStamp = 0;
  // Note: one energy balance per tick: PV + fuel cell + storage vs demand in priority order; power management sheds by priority, without it the main bus collapses.
  function powerTick(dt) {
    const P = S.power;
    const sun = sunFrac();
    P.sun = sun;
    let pv = 0;
    for (let k = 0; k < 6; k++) { const g = S.gen['power.pv.s' + (k + 1)]; g.out = PV_KW * sun * g.cond; pv += g.out; }
    const fc = S.gen['power.fuel_cell'];
    // Note: circuit state once per tick: feeder breaker, feeder closed, source bus.
    const stamp = ++circStamp;
    for (const cid in S.circuits) {
      const c = S.circuits[cid];
      let r = CIRC.get(cid);
      if (r === undefined) { r = { f: null, src: null, pr: 0, closed: false, st: 0, kb: null, ks: null, kn: null }; CIRC.set(cid, r); }
      if (r.kb !== c.bus || r.ks !== c.source || r.kn !== c.name) { r.f = c.source === c.bus ? kcat(kcat(kcat('power.cb.', c.bus), '.'), c.name) : kcat(kcat('power.cb.', c.source), '.tie'); r.kb = c.bus; r.ks = c.source; r.kn = c.name; }
      const cab = S.cables[cid];
      r.src = c.source; r.pr = c.priority || 0; r.closed = !c.xfer && !(cab && cab.severed) && brk(r.f).state === 'closed'; r.st = stamp;
    }
    const LA = loadsArr();
    const dem = [0, 0, 0, 0, 0];
    for (const x of LA) { let cs = CIRC.get(x.L.circuit); if (cs !== undefined && cs.st !== stamp) cs = undefined; x.cs = cs; x.L.live = !!(cs && cs.closed); x.pr = (cs && cs.pr) || x.L.priority; if (x.L.live) dem[x.pr] += x.L.demand; }
    const total = dem[1] + dem[2] + dem[3] + dem[4];
    const stores = [S.stores['power.store_a'], S.stores['power.store_b']].filter((s) => s.cond > 0);
    let disMax = 0;
    for (const s of stores) disMax += Math.min(STORE_DIS * s.cond, (s.kWh / (dt / 3600)) * 0.95);
    // Note: C12-PLANT-E: the fuel cell starts on its run_request (GEN_DRV, written by plant.power_management); 20 s start, 10 s run-down; reactant regenerates from surplus.
    const fcWant = !!fc.runReq;
    fc.run = fcWant && fc.reactant > 0 && fc.cond > 0 ? Math.min(1, fc.run + dt / 20) : Math.max(0, fc.run - dt / 10);
    const fcAvail = fc.run * FC_KW * fc.cond * (fc.reactant > 0 ? 1 : 0);
    const supplyMax = pv + fcAvail + disMax;
    // Note: C12-PLANT-E: the priority contactor groups open as plant.power_management requests (SHED_CTR shed_from); the decision is installed source.
    const shedFrom = clamp(Math.round(fin(P.shedReq, 5)), 1, 5);
    P.dem = dem; P.capKW = supplyMax;
    // Note: physical limit: connected demand above what generation, fuel cell and storage converters can deliver collapses the main bus after the converters' 2 s overload rating.
    let conn = 0;
    for (let p = 1; p < shedFrom && p <= 4; p++) conn += dem[p];
    if (conn > supplyMax + 1) { P.olT = fin(P.olT, 0) + dt; if (P.olT > 2) P.collapse = 30; }
    else { P.olT = 0; if (P.collapse > 0) P.collapse = Math.max(0, P.collapse - dt); }
    const collapsed = P.collapse > 0;
    // Note: bus state: main energised when anything can supply; each bus needs its main feeder breaker.
    const mainOn = !collapsed && supplyMax > 1;
    P.mainOn = mainOn;
    for (const b of BUSES) {
      const bb = P.bus[b];
      bb.on = mainOn && brk(kcat(kcat('power.cb.', b), '.main')).state === 'closed' && bb.cond > 0;
      const bk = kcat('busoff:', b);
      if (!bb.on) raiseOnce(bk, 'E-PWR-0103', 'power.bus.' + b, 'no voltage'); else if (S.latch[bk]) clearLatch(bk);
    }
    let served = 0;
    const cbKW = {}, busKW = {};
    const heat = P.heat || (P.heat = { a: 0, b: 0, c: 0, d: 0 });
    heat.a = LOOPS.a.base; heat.b = LOOPS.b.base; heat.c = LOOPS.c.base; heat.d = LOOPS.d.base;
    const now = ops.clock.t;
    for (const x of LA) {
      const L = x.L, cs = x.cs;
      const was = L.powered;
      L.shed = x.pr >= shedFrom;
      L.powered = L.live && !L.shed && !collapsed && !!cs && P.bus[cs.src].on && !interlockedT(x.T);
      if (L.powered) {
        served += L.demand;
        cbKW[cs.f] = (cbKW[cs.f] || 0) + L.demand;
        busKW[cs.src] = (busKW[cs.src] || 0) + L.demand;
        // Note: most electrical load ends as cabin/equipment heat; 35 % reaches the bus's thermal loop directly.
        if (x.h.heatLoop && !x.T) heat[x.h.heatLoop] += L.demand * 0.35;
        if (!was && x.h.onRestart && L.lostAt !== undefined && now - L.lostAt > 0.2) { try { x.h.onRestart(1e9); } catch (e) { H.error('plant restart ' + x.id, e); } }
      } else if (was) L.lostAt = now;
    }
    if (shedFrom <= 4) raiseOnce('shed:' + shedFrom, 'E-PWR-0106', 'ctl.power', 'priority ≥ ' + shedFrom + ' shed'); else if (P.shedFrom <= 4) { for (let p = 1; p <= 4; p++) clearLatch('shed:' + p); }
    if (collapsed) raiseOnce('collapse', 'E-PWR-0107', 'power.bus.main', 'demand ' + Math.round(conn) + ' kW > supply ' + Math.round(supplyMax) + ' kW'); else if (S.latch.collapse) clearLatch('collapse');
    // Note: balance: surplus charges storage (charge limit), then fuel-cell reactant, rest is curtailed; deficit discharges storage by priority.
    let net = pv + fcAvail - served;
    let fcOut = fcAvail;
    if (net > 0 && fcAvail > 0) { const back = Math.min(net, fcAvail); fcOut -= back; net -= back; }
    let batKW = 0;
    const order = stores.length > 1 && stores[1].priority < stores[0].priority ? [stores[1], stores[0]] : stores;
    for (const s of [S.stores['power.store_a'], S.stores['power.store_b']]) s.kw = 0;
    P.curtailKW = 0; P.regenKW = 0; P.deficitKW = 0;
    if (net > 0) {
      for (const s of order) {
        const lim = s.charge_limit / 100;
        if (s.kWh / STORE_KWH >= lim) continue;
        const c = Math.min(net, STORE_CHG * s.cond, ((lim * STORE_KWH - s.kWh) / (dt / 3600)) / 0.95);
        s.kWh += (c * 0.95 * dt) / 3600; s.kw = -c; net -= c; batKW -= c;
      }
      if (net > 0 && fc.reactant < 1) { const r = Math.min(net, 1200); fc.reactant = Math.min(1, fc.reactant + (r * 0.5 * dt) / 3600 / FC_KWH); net -= r; P.regenKW = r; }
      P.curtailKW = net;
    } else {
      let need = -net;
      for (const s of order) {
        if (need <= 0) break;
        const d = Math.min(need, STORE_DIS * s.cond, (s.kWh / (dt / 3600)) * 0.95);
        s.kWh = Math.max(0, s.kWh - ((d / 0.95) * dt) / 3600); s.kw = d; need -= d; batKW += d;
      }
      P.deficitKW = need;
    }
    if (fcOut > 0) fc.reactant = Math.max(0, fc.reactant - (fcOut * dt) / 3600 / FC_KWH);
    fc.out = fcOut;
    P.pvKW = pv; P.loadKW = served; P.batKW = batKW; P.fcKW = fcOut; P.shedFrom = shedFrom; P.demandKW = total;
    P.mode = collapsed ? 'COLLAPSE' : shedFrom <= 4 ? 'SHED' : sun < 0.5 ? 'ECLIPSE' : 'SUN';
    heat.a += 0.04 * pv + 0.05 * Math.abs(batKW) + fcOut;
    P.cbKW = cbKW;
    for (const b of BUSES) P.bus[b].kW = busKW[b] || 0;
    // Note: slow overcurrent trip (I²t) when a breaker carries more than its rating.
    for (const id in cbKW) {
      const kw = cbKW[id], b = brk(id), rating = breakerRating(id);
      if (kw > rating) b.heat += ((kw / rating) ** 2 - 1) * dt; else if (b.heat > 0) b.heat = Math.max(0, b.heat - dt * 0.1);
      if (b.heat > 20) { b.heat = 0; tripBreaker(id, 'time-overcurrent ' + Math.round(kw) + ' kW > rating ' + Math.round(rating) + ' kW'); }
    }
    // Note: dead-ship bookkeeping for the ship-loss rule.
    if (supplyMax < 1) S.ship.deadFor += dt; else S.ship.deadFor = 0;
  }
  // Note: a latched software high-temperature trip opens the supply interlock of the loop's protected (thermally attached) equipment.
  // Note: C12-PLANT-E: L.tripped is the physical interlock contactor (ILK_DRV); whether and when it opens is decided by the loop program.
  function interlockedT(T) {
    if (!T) return false;
    return !!S.thermal[T.loop].tripped;
  }
  // Note: breaker rating: 1.6× the nominal load normally connected to it (min 50 kW); ties 900 kW, mains 6 MW.
  const RATING = new Map();
  const RCLASS = new Map(); // Note: FINAL-INT: breaker id → 6000 (main) | 900 (tie) | 0 (circuit), a fixed property of the id.
  function breakerRating(id) {
    if (S.ratings[id]) return S.ratings[id];
    let cls = RCLASS.get(id);
    if (cls === undefined) { cls = /\.main$/.test(id) ? 6000 : /\.tie$/.test(id) ? 900 : 0; RCLASS.set(id, cls); }
    if (cls) return cls;
    let r = RATING.get(id);
    if (r === undefined || RATING.n !== LOADS.size) {
      if (RATING.n !== LOADS.size) { RATING.clear(); RATING.n = LOADS.size; }
      let nom = 0;
      for (const [lid, h] of LOADS) { const L = S.loads[lid]; const c = S.circuits[h.circuit]; if (L && c && 'power.cb.' + c.bus + '.' + c.name === id) nom += fin(L.rateKW, 1.6 * L.kW); }
      r = Math.max(50, nom);
      RATING.set(id, r);
    }
    return r;
  }
  function circuitLiveIgnoringBus(cid) {
    const c = S.circuits[cid];
    if (!c || c.xfer) return false;
    if (S.cables[cid] && S.cables[cid].severed) return false;
    return brk(feederOf(cid)).state === 'closed';
  }
  function busEnergisedFor(cid) { const c = S.circuits[cid]; return !!c && busEnergised(c.source); }
  function socFrac() { let e = 0, cap = 0; for (const sid of ['power.store_a', 'power.store_b']) { e += S.stores[sid].kWh; cap += STORE_KWH; } return e / cap; }
  function hostAlive(id) { return ops.equip.alive(id); }

  // ================================================================ THERMAL
  const LOOPS = {
    a: { label: 'Loop A · power conversion and machinery', sector: 3, room: 'Machine Hall 1', mass: 60000, mdot: 120, pumpKW: 250, area: 26000, panels: 24, base: 60, exposure: 'ext.ring.s3' },
    b: { label: 'Loop B · Operations Centre equipment bay', sector: 3, room: 'Machine Hall 1', mass: 1200, mdot: 3, pumpKW: 6, area: 160, panels: 8, base: 12, exposure: 'ext.ring.s4' },
    c: { label: 'Loop C · habitat and life support', sector: 4, room: 'Machine Hall 1', mass: 40000, mdot: 80, pumpKW: 160, area: 16000, panels: 16, base: 40, exposure: 'ext.ring.s5' },
    d: { label: 'Loop D · garden and fabrication', sector: 5, room: 'Machine Hall 1', mass: 30000, mdot: 60, pumpKW: 120, area: 12000, panels: 12, base: 30, exposure: 'ext.ring.s6' },
  };
  const CP = 3600; // Note: water-glycol specific heat (J/kg/K).
  const LOOP_KEYS = ['a', 'b', 'c', 'd'];
  const FACTORY = { pump_speed: 35, setpoint: 24, high_temp_trip: 60, trip_enabled: true, mode: 'default' };
  const loopKey = (l) => { const m = /([a-d])$/.exec(String(l || '')); return m ? m[1] : null; };
  const THERM = new Map(); // Note: thermal attachments id → {loop, G0, C, damageC} (static); state in S.thermalDev[id].
  function thermalAttach(id, o) {
    o = o || {};
    const lk = loopKey(o.loop) || 'c';
    THERM.set(id, { loop: lk, G0: fin(o.G, id === 'comms.receiver_b' ? 180 : 400 + 20 * fin(o.heatKW, 1)), C: fin(o.C, id === 'comms.receiver_b' ? 20000 : 50000), damageC: fin(o.damageC, 85) });
    THERM.rev = (THERM.rev || 0) + 1; // Note: FINAL-INT: invalidates cached attachment lookups.
    if (!S.thermalDev[id]) S.thermalDev[id] = { heatKW: fin(o.heatKW, 0), T: S.thermal[lk].Ts + 3, cond: 1 };
    return {
      id,
      tempC: () => (S && S.thermalDev[id] ? S.thermalDev[id].T : NaN),
      setHeat: (kW) => { if (S && S.thermalDev[id]) S.thermalDev[id].heatKW = Math.max(0, fin(kW, 0)); },
      tripped: () => !!(S && S.thermal[lk].tripped),
      condition: () => (S && S.thermalDev[id] ? S.thermalDev[id].cond : 1),
    };
  }
  function pumpFlowFrac(k) {
    const L = S.thermal[k], p = S.pumps['thermal.pump_' + k];
    const inv = L.coolant / LOOPS[k].mass;
    const cav = sat((inv - 0.45) / 0.25);
    if (inv < 0.7) raiseOnce('cav:' + k, 'E-THM-0202', 'thermal.pump_' + k, 'coolant ' + Math.round(inv * 100) + ' %'); else clearLatch('cav:' + k);
    return p.actual * cav;
  }
  const rad0 = (k) => S.radiators['thermal.radiator_' + k] || {};
  function thermalTick(dt) {
    const sun = S.power.sun;
    const Tsink = 200 + 30 * sun; // Note: effective radiative sink (K) for edge-on hull panels: colder in eclipse.
    const heat = S.power.heat || { a: 0, b: 0, c: 0, d: 0 };
    for (const k of Object.keys(LOOPS)) {
      const Lp = LOOPS[k], L = S.thermal[k];
      const frac = Math.max(0.01, pumpFlowFrac(k));
      const mdot = Lp.mdot * frac * (L.coolant / Lp.mass);
      const mcp = Math.max(1, mdot * CP);
      // Note: attached equipment exchange heat with the supply coolant through cold plates (conductance ∝ flow^0.8).
      let qDev = 0;
      for (const [id, T] of THERM) {
        if (T.loop !== k) continue;
        const d = S.thermalDev[id];
        const G = T.G0 * Math.pow(frac, 0.8) * S.hx[k].cond + 3;
        const q = G * (d.T - L.Ts);
        const heatW = (L.tripped ? 0 : 1) * d.heatKW * 1000;
        d.T += ((heatW - q) * dt) / T.C;
        qDev += q;
        // Note: VAL-THERMAL: above the qualified limit (damageC, 85 degC industrial) wear-out doubles per 10 K (Arrhenius, Ea ≈ 0.7 eV): ~64 h to failure at 85 degC, ~4 h at 125, ~15 min at 165 degC.
        if (d.T > T.damageC) { d.cond = Math.max(0, d.cond - (dt * Math.pow(2, (d.T - T.damageC - 40) / 10)) / 14400); raiseOnce('ovt:' + id, 'E-THM-0207', id, Math.round(d.T) + ' degC'); } else if (d.T < T.damageC - 5) clearLatch('ovt:' + id);
      }
      const Q = heat[k] * 1000 + qDev + (rad0(k).solarUntil > ops.clock.t ? fin(rad0(k).solarW, 0) : 0);
      // Note: radiator path: bypass fraction b through the radiator, NTU with a linearised radiative coefficient; isolated sections do not radiate.
      const rad = S.radiators['thermal.radiator_' + k];
      const A = Lp.area * rad.cond * (NH3_LINES[k] ? nh3Factor(k) : 1);
      const Tr = L.Tr + K0;
      const heff = Tr > Tsink + 0.5 ? (0.9 * SIGMA * (Tr ** 4 - Tsink ** 4)) / (Tr - Tsink) : 0.9 * SIGMA * 4 * Tsink ** 3;
      const mrad = mcp * L.bypass;
      const NTU = (heff * A) / Math.max(1, mrad);
      const qRad = Math.max(0, mrad * (Tr - Tsink) * (1 - Math.exp(-NTU)));
      const Tmix = L.Tr - qRad / mcp;
      const Cn = (Lp.mass * CP) / 2;
      L.Tr += ((mcp * (L.Ts - L.Tr) + Q) * dt) / Cn;
      L.Ts += ((mcp * (Tmix - L.Ts)) * dt) / Cn;
      L.Q = Q / 1000; L.qRad = qRad / 1000; L.flow = mdot / 1.04; // Note: L/s at 1.04 kg/L.
      rad.Tp = (L.Tr + Tmix) / 2;
      // Note: coolant leaking from a punctured radiator until its excess-flow fuses isolate the sections.
      if (rad.leak > 0) { const m = Math.min(rad.leak * dt, L.coolant); L.coolant -= m; rad.leakLeft -= m; if (rad.leakLeft <= 0) rad.leak = 0; }
      // Note: mechanical relief (not configurable): vents coolant while the hot leg boils.
      if (L.Tr > 105) { L.coolant = Math.max(0, L.coolant - 0.5 * dt * (Lp.mass / 30000)); L.relief = true; raiseOnce('relief:' + k, 'E-THM-0203', 'thermal.loop_' + k, 'outlet ' + Math.round(L.Tr) + ' degC'); } else { L.relief = false; if (L.Tr < 95) clearLatch('relief:' + k); }
    }
  }
  // Note: C12-PLANT-E: loop regulation, pump command and the software trip are the installed programs plant.thm_loop_a..d on each controller; native code keeps the valve stroke, the contactor and the controller boot (THM_CTL is not alive while booting, so LANG's STARTUP event marks the boot end).
  // Note: protected-equipment supply contactor of loop k (ILK_DRV); opening it is reported as the controller's software trip.
  function setInterlock(k, open, by) {
    const L = S.thermal[k];
    if (open && !L.tripped) { L.tripped = true; raiseOnce('thtrip:' + k, 'E-THM-0201', 'thermal.controller_' + k, 'interlock opened by ' + (by || 'thermal.controller_' + k) + ' at outlet ' + L.Tr.toFixed(1) + ' degC (trip ' + fin(S.ctl['thermal.controller_' + k].high_temp_trip, 0) + ' degC)'); }
    else if (!open && L.tripped) { L.tripped = false; clearLatch('thtrip:' + k); }
  }
  // Note: garden circulation fans: speed ramps to the request (10 s) while supplied, coasts down (30 s) without; demand follows the fan law (n³).
  function fanTick(dt) {
    const B = S.bio, d = REG.get('garden.fans'), on = d.load.powered();
    const tgt = on ? sat(fin(B.fanReq, 1)) : 0, n = fin(B.fanN, 1);
    B.fanN = n + (tgt - n) * (1 - Math.exp(-dt / (tgt > n ? 10 : 30)));
    d.load.setDemand(600 * Math.max(0.02, B.fanN ** 3));
  }
  // Note: bypass valve actuators stroke towards their request in 30 s (full travel) while the loop instrumentation circuit is live; unpowered they hold.
  function valveTick(dt) {
    for (const k of LOOP_KEYS) {
      const L = S.thermal[k];
      if (!Number.isFinite(L.vreq)) L.vreq = L.bypass;
      if (!REG.get('thermal.loop_' + k).load.powered()) continue;
      L.bypass = clamp(L.bypass + clamp(L.vreq - L.bypass, -dt / 30, dt / 30), 0, 1);
    }
  }
  // Note: pump drives: speed follows the single drive reference with a 5 s ramp; unpowered or stopped drives coast down.
  function pumpTick(dt) {
    const PU = S.pumps;
    for (const id in PU) {
      const p = PU[id];
      const d = REG.get(id);
      const powered = d && d.load ? d.load.powered() : true;
      const cmd = p.stopped || !powered || p.cond <= 0 ? 0 : fin(p.refSel === 'local' ? fin(p.hand, p.local) : p.local, 0) / 100;
      const target = cmd * (p.cond > 0 ? Math.min(1, 0.4 + 0.6 * p.cond) : 0);
      if (p.cond <= 0 && Number.isFinite(p.seizedT)) p.actual = 0;
      else p.actual += (target - p.actual) * (1 - Math.exp(-dt / (target > p.actual ? 5 : 12)));
      if (d && d.load) d.load.setDemand(p.kW * Math.max(0.02, p.actual ** 3));
      if (!p.stopped && powered && cmd > 0.05 && p.actual < cmd * 0.3 && ops.clock.t - (p.cmdT || 0) > 30) raiseOnce(kcat('pumpnr:', id), id.startsWith('water.') ? 'E-WTR-0503' : 'E-THM-0206', id, 'actual ' + Math.round(p.actual * 100) + ' %'); else if (p.actual >= cmd * 0.5) clearLatch(kcat('pumpnr:', id));
    }
  }
  // Note: a setting write changes the running configuration: from the factory default it becomes a regulating local edit (other values stay factory).
  function editCtl(cid, k, v) {
    const c = S.ctl[cid];
    c[k] = v;
    if (c.mode === 'default') c.mode = 'regulate';
    c.config_source = 'local edit';
    return { note: k + ' written to the configuration registers of ' + cid + ' (its loop program reads them on its next cycle)' };
  }
  // Note: restart behaviour is device design: controllers A, C, D keep their applied configuration in non-volatile memory; controller B (older unit) has volatile configuration and boots on its factory default.
  function factoryRegisters(c) { c.mode = 'default'; c.config_source = 'default'; c.pump_speed = FACTORY.pump_speed; c.setpoint = FACTORY.setpoint; c.high_temp_trip = FACTORY.high_temp_trip; c.trip_enabled = FACTORY.trip_enabled; }
  const NVRAM = { 'thermal.controller_a': true, 'thermal.controller_b': false, 'thermal.controller_c': true, 'thermal.controller_d': true };
  function controllerRestart(id) {
    const c = S.ctl[id];
    if (!c) return;
    if (NVRAM[id]) { c.bootUntil = ops.clock.t + 20; c.restarts = (c.restarts || 0) + 1; return; }
    factoryRegisters(c);
    c.bootUntil = ops.clock.t + 20; c.restarts = (c.restarts || 0) + 1;
    // Note: the output card resets: the drive reference falls to the factory minimum while the controller boots.
    const p = S.pumps['thermal.pump_' + id.slice(-1)];
    if (p) { p.local = FACTORY.pump_speed; p.src = id; }
    raiseOnce('restart:' + id + ':' + c.restarts, 'E-THM-0205', id, 'restarted ' + ops.clock.fmt() + ' on stored default configuration');
  }
  JOBS.fill = (j, dt) => {
    const r = S.stores2['thermal.coolant_reserve'], L = S.thermal[j.loop], cap = LOOPS[j.loop].mass * 1.02;
    const powered = REG.get('thermal.loop_' + j.loop).load.powered();
    const q = powered ? Math.min(0.5 * dt, j.left, r.kg, Math.max(0, cap - L.coolant)) : 0;
    r.kg -= q; L.coolant += q; j.left -= q;
    const o = ops.op.get(j.op);
    if (o) o.progress = sat(1 - j.left / j.want);
    if (j.left <= 0.01 || L.coolant >= cap - 0.01) { endJob(j, { status: 'done', note: Math.round(j.want - j.left) + ' kg added' }); return; }
    if (ops.clock.t - j.t0 > 5 && (r.kg <= 0 || !powered)) endJob(j, { status: 'failed', error: { code: 'E-THM-0202', detail: (r.kg <= 0 ? 'coolant reserve empty' : 'fill pump has no supply') + ' after ' + Math.round(j.want - j.left) + ' kg' } });
  };
  JOBS.cfg_xfer = (j) => {
    const o = ops.op.get(j.op);
    if (!o) { delete S.jobs[j.op]; return; }
    const id = j.dev;
    // Note: the controller must be alive and the path from the issuing host/terminal must carry the acknowledgement.
    const reach = ops.equip.alive(id) && (!j.from || ops.net.reachable(j.from, id));
    if (!reach) { if (!j.noAckNoted) { j.noAckNoted = true; ops.op.update(o, { note: 'no acknowledgement from ' + id }); } j.t0 = ops.clock.t - Math.min(j.progress || 0, 25); return; }
    j.progress = ops.clock.t - j.t0;
    ops.op.update(o, { progress: Math.min(1, j.progress / 25) });
    if (j.progress < 25) return;
    const c = S.ctl[id], data = j.data || {};
    const take = (k, unit) => { const v = data[k]; if (v === undefined) return undefined; return ops.isQty(v) ? ops.qtyIn(v, unit) : v; };
    const ps = take('pump_speed', '%'), spt = take('setpoint', 'degC'), tr = take('high_temp_trip', 'degC');
    if (ps !== undefined) c.pump_speed = clamp(+ps, 0, 100);
    if (spt !== undefined) c.setpoint = +spt;
    if (tr !== undefined) c.high_temp_trip = +tr;
    if (data.trip_enabled !== undefined) c.trip_enabled = !!data.trip_enabled;
    c.mode = ['regulate', 'fixed'].includes(data.mode) ? data.mode : 'regulate';
    c.config_source = j.record;
    endJob(j, { status: 'done', result: j.record, note: 'configuration ' + j.record + ' applied' });
  };

  // ================================================================ ATMOSPHERE: compartments, boundaries
  const V_RING_CELL = (2 * Math.PI * C.R_TUBE * Math.PI * C.TUBE_R * C.TUBE_R) / 12;
  const V_GARDEN = (4 / 3) * Math.PI * Math.pow(C.SPHERE_INNER, 3);
  const V_SPOKE = Math.PI * C.SPOKE_R * C.SPOKE_R * (C.CEIL_RHO - C.SPHERE_INNER);
  // ================================================================ HAZ-SIM: fire zones (geometry from 30-ring.js layout constants; headless-safe)
  const CL_M = C.CHUNK_DTHETA * C.R_FLOOR, CIRC_M = C.TAU * C.R_FLOOR, FR_M = C.R_FLOOR + 10.5;
  const segMidS = (k) => (16 * k + 8) * CL_M;
  const cellOfS = (s) => { const ch = (((s % CIRC_M) + CIRC_M) % CIRC_M) / CL_M; return cellAfterGate(((Math.floor((ch - 4) / 8) % 12) + 12) % 12); };
  // Note: zone kinds: deck (whole deck building: s ± ls, facade |y| 15.5, depth D, height h), droom (deck back-band room), level (below-deck back-band room), pipe (lower-hull pipeway, not walkable).
  // Note: stn = fire station [s offset from zone s, y, yaw (0 faces +s, π/2 faces +y)]: a wall spot in the zone's main room beside its door, ≥ 1.2 m off the walk-in path (checked against 30-ring geometry by tests/hazfx-walk.js and tests/hazclose-cands.js).
  const ZDEF = {
    mh1: { label: 'Machine Hall 1', kind: 'deck', s: () => segMidS(3) - 150, side: 1, ls: 34, D: 19, h: 11, entry: -20, stn: [4.6, 23.9, Math.PI / 2], fuel: 'machine', mist: true, ach: 6 },
    mh2: { label: 'Machine Hall 2', kind: 'deck', s: () => segMidS(3) - 70, side: 1, ls: 34, D: 19, h: 11, entry: -20, stn: [2.6, 23.9, Math.PI / 2], fuel: 'machine', mist: true, ach: 6 },
    pwr: { label: 'Power Conditioning', kind: 'deck', s: () => segMidS(3) - 120, side: -1, ls: 24, D: 19, h: 13, entry: -14, stn: [-11.4, -23.9, -Math.PI / 2], fuel: 'electrical', ach: 6 },
    switch: { label: 'Switchgear & Storage', kind: 'deck', s: () => segMidS(3) - 50, side: -1, ls: 30, D: 19, h: 8, entry: 0, stn: [-17.6, -23.9, -Math.PI / 2], fuel: 'electrical', ach: 6 },
    eclss: { label: 'ECLSS-A · Air Revitalization', kind: 'deck', s: () => segMidS(4) - 95, side: 1, ls: 62, D: 19, h: 12, entry: -40, stn: [-37.4, 23.9, Math.PI / 2], fuel: 'machine', ach: 6 },
    ops: { label: 'Operations Centre', kind: 'deck', s: () => 122, side: 1, ls: 36, D: 18, h: 8.4, entry: -20, stn: [-27.6, 30, 0], fuel: 'office', ach: 6 },
    fab: { label: 'Fabrication Hall', kind: 'deck', s: () => segMidS(5) - 120, side: 1, ls: 56, D: 19, h: 10, entry: -40, stn: [-25.4, 23.9, Math.PI / 2], fuel: 'machine', ach: 6 },
    galley: { label: 'Galley (Crew Commons)', room: 'GALLEY', kind: 'droom', s: () => segMidS(0) - 135, side: -1, u0: -60, u1: -40, D: 19, h: 3.3, stn: [-47.4, -23.9, -Math.PI / 2], fuel: 'galley', mist: true, ach: 15 },
    datahall_a: { label: 'Data Hall A (Home Core)', room: 'DATA HALL A', kind: 'level', s: () => C.HOME_CORE.portal.chunk * CL_M + 120, side: 1, u0: -12, u1: 24, stn: [8.6, -2.4, -Math.PI / 2], fuel: 'data', mist: true, ach: 20, parent: 'atm.home_core' },
    datahall_d: { label: 'Data Hall D (Haven D)', room: 'DATA HALL D', kind: 'level', s: () => segMidS(3) + 70, side: 1, u0: -60, u1: -20, stn: [-37.4, -2.4, -Math.PI / 2], fuel: 'data', mist: true, ach: 20 },
    pipeway_a: { label: 'Lower-hull pipeway A (loop A ammonia run)', kind: 'pipe', s: () => segMidS(3) - 110, V: 800, sector: 3, fuel: 'pipe', ach: 2, loop: 'a' },
    pipeway_c: { label: 'Lower-hull pipeway C (loop C ammonia run)', kind: 'pipe', s: () => segMidS(4) - 95, V: 800, sector: 4, fuel: 'pipe', ach: 2, loop: 'c' },
    pipeway_d: { label: 'Lower-hull pipeway D (loop D ammonia run)', kind: 'pipe', s: () => segMidS(5) - 120, V: 800, sector: 5, fuel: 'pipe', ach: 2, loop: 'd' },
  };
  // Note: fire seats [s from the zone rect's s0, y]: clear floor spots (≥ 0.5 m from colliders) within 1.6 m of equipment in the zone's main rooms, from 30-ring colliders (tests/fire-real-seats.js); pipeways have no walkable interior and keep no seat.
  const SEATS = {
    mh1: [[36, 25], [2.5, 28], [60, 33.5], [20, 33], [46.5, 33], [13, 24.5], [53.5, 25], [30, 33]],
    mh2: [[35.5, 33], [2.5, 26], [61, 25.5], [20, 24.5], [47, 25], [12, 33], [53.5, 33], [25.5, 33]],
    pwr: [[27.5, -24.5], [4.5, -33.5], [43.5, -33.5], [18.5, -33], [29, -33.5], [19, -25], [36, -32.5], [11.5, -32.5]],
    switch: [[23, -31.5], [59, -24.5], [1, -27], [42, -33], [33, -24.5], [13.5, -24.5], [48.5, -24.5], [54, -33.5]],
    eclss: [[67, 25.5], [7, 33.5], [117, 33.5], [36.5, 25], [93, 24.5], [52, 24.5], [17, 25.5], [77, 33.5]],
    ops: [[35.5, 27], [71, 31.5], [1, 32.5], [46, 32], [10.5, 27.5], [26, 32], [65, 25], [2.5, 24.5]],
    fab: [[38.5, 25], [111, 27.5], [74.5, 30.5], [2.5, 30], [20, 24.5], [56, 30.5], [95, 25.5], [29, 30]],
    galley: [[9.5, -32], [19, -32.5], [1, -32.5], [5, -26.5], [14, -26.5], [9.5, -27], [14, -32.5], [4.5, -30.5]],
    datahall_a: [[18, -7.5], [1, -14], [35, -14], [6.5, -3.5], [29.5, -3.5], [10, -11.5], [26, -11.5], [1, -7]],
    datahall_d: [[20.5, -11.5], [1, -3.5], [39, -3.5], [9, -11.5], [28, -3.5], [39, -14], [14.5, -3.5], [1, -14]],
  };
  // Note: A30 widened every deck hall by 2.5 m (30-ring.js HALL_W); back bands start 2.5 m deeper, so depth, fire stations and seats of deck and deck-room zones shift outward by this.
  const HALL_ADD = 2.5, ySh = (y, d) => (d.kind === 'deck' || d.kind === 'droom' ? y + Math.sign(y) * HALL_ADD : y);
  const ZONE_KEYS = Object.keys(ZDEF);
  const ZLIST = [];
  const ZBY = {}; // Note: compartment id → zone record.
  const posAtS = (s, y, rho) => [rho * Math.cos(s / C.R_FLOOR), y, rho * Math.sin(s / C.R_FLOOR)];
  function buildZones() {
    if (ZLIST.length) return;
    for (const key of ZONE_KEYS) {
      const d = ZDEF[key], s = d.s();
      const z = { key, cid: key.startsWith('pipeway_') ? 'atm.pipeway.' + key.slice(8) : 'atm.room.' + key, label: d.label, kind: d.kind, fuel: d.fuel, mist: !!d.mist, loop: d.loop || null };
      let s0, s1, y0, y1, r0, r1, floorRho, h, entryS, entryY;
      if (d.kind === 'deck') { s0 = s - d.ls; s1 = s + d.ls; const ya = d.side * 15.5, yb = d.side * (15.5 + d.D + HALL_ADD); y0 = Math.min(ya, yb); y1 = Math.max(ya, yb); h = d.h; floorRho = C.R_FLOOR; entryS = s + d.entry; entryY = d.side * 17; }
      else if (d.kind === 'droom') { s0 = s + d.u0; s1 = s + d.u1; const ya = d.side * (15.5 + 8 + HALL_ADD), yb = d.side * (15.5 + d.D + HALL_ADD); y0 = Math.min(ya, yb); y1 = Math.max(ya, yb); h = d.h; floorRho = C.R_FLOOR; entryS = (s0 + s1) / 2; entryY = d.side * (24.5 + HALL_ADD); }
      else if (d.kind === 'level') { s0 = s + d.u0; s1 = s + d.u1; const ya = d.side * (15 - 17), yb = d.side * (15 - 30); y0 = Math.min(ya, yb); y1 = Math.max(ya, yb); h = 3; floorRho = FR_M; entryS = (s0 + s1) / 2; entryY = d.side * -3; }
      if (d.kind === 'pipe') {
        z.V = d.V; z.sector = d.sector; z.parent = cellOfS(s); z.floor = 100; z.rect = null; z.center = posAtS(s, 20, C.R_FLOOR + 6); z.station = null; z.area = 200;
      } else {
        r0 = floorRho - h - 0.5; r1 = floorRho + 1;
        z.rect = { s0, s1, y0, y1, r0, r1 };
        z.V = (s1 - s0) * (y1 - y0) * h;
        z.area = (s1 - s0) * (y1 - y0);
        z.parent = d.parent || cellOfS((s0 + s1) / 2);
        z.sector = Math.floor((((((s0 + s1) / 2) % CIRC_M) + CIRC_M) % CIRC_M) / (CIRC_M / 6));
        z.center = posAtS((s0 + s1) / 2, (y0 + y1) / 2, floorRho);
        z.station = d.stn ? posAtS(s + d.stn[0], ySh(d.stn[1], d), floorRho) : posAtS(entryS, entryY, floorRho);
        z.stationYaw = d.stn ? d.stn[2] : null;
        z.seats = (SEATS[key] || []).map(([u, y]) => posAtS(s0 + u, ySh(y, d), floorRho));
        z.h = h;
      }
      // Note: HVAC exchange (m3/s) at design air changes per hour; wall conductance 3 W/m2K over the envelope.
      z.Qv = (d.ach * z.V) / 3600;
      const L = z.rect ? z.rect.s1 - z.rect.s0 : 100, W = z.rect ? z.rect.y1 - z.rect.y0 : 4, HH = z.h || 2;
      z.UA = 3 * 2 * (L * W + L * HH + W * HH);
      ZLIST.push(z); ZBY[z.cid] = z;
    }
  }
  function buildCompartments() {
    buildZones();
    const add =(id, label, V, zone, sector, g, s, env, meta) => { const c = Object.assign({ id, label, V, zone, sector, gShield: g, sShield: s, env }, meta || {}); CIDX[id] = COMPS.length; COMPS.push(c); };
    for (let k = 0; k < 6; k++) add('atm.lobby_' + L6[k], 'Spoke ' + L6[k].toUpperCase() + ' lobby cell', V_RING_CELL, 'ring', k, 0.41, 0.15, 'ring');
    for (let k = 0; k < 6; k++) add('atm.ring.s' + (k + 1), 'Ring sector ' + (k + 1) + ' · ' + C.SEGMENT_PROGRAMS[k], V_RING_CELL - (k === 0 ? 45000 : 0), 'ring', k, 0.41, 0.15, 'ring');
    for (let k = 0; k < 6; k++) add('atm.spoke_' + L6[k], 'Spoke ' + L6[k].toUpperCase(), V_SPOKE, 'ring', k, 0.3, 0.25, 'ring');
    add('atm.garden', 'Hub Garden', V_GARDEN, 'garden', 'garden', 0.085, 0.03, 'garden');
    add('atm.home_core', 'Home Core (Haven A)', 45000, 'ring', 0, 0.03, 0.004, 'ring');
    add('atm.spindle', 'Spindle and cupola', 20000, 'garden', 'garden', 0.5, 0.3, 'garden');
    add('atm.lock.hull_4', 'Hull service lock 4', 12, 'ring', 3, 0.8, 0.6, 'ring', { lk: 'hull_4' });
    add('atm.lock.hull_6', 'Hull access lock 6', 80, 'ring', 5, 0.8, 0.6, 'ring', { lk: 'hull_6' });
    // Note: FIX-F2: spindle docking port vestibules are lock volumes of their own (between the spindle and the docking hatch).
    add('atm.lock.port_a', 'Spindle docking port A vestibule', 15, 'garden', 'garden', 0.5, 0.3, 'garden', { lk: 'port_a' });
    add('atm.lock.port_b', 'Spindle docking port B vestibule', 15, 'garden', 'garden', 0.5, 0.3, 'garden', { lk: 'port_b' });
    // Note: HAZ-SIM: fire zones (enclosed buildings, rooms, lower-hull pipeways) are small compartments inside their parent volume.
    for (const z of ZLIST) {
      const par = COMPS[CIDX[z.parent]];
      add(z.cid, z.label, z.V, 'ring', z.sector, par.gShield, par.sShield, 'ring', { room: true, zkey: z.key, parent: z.parent, walkable: !!z.rect });
      par.V -= z.V;
    }
  }
  function gasInit(zone, T) {
    const tc = T - K0;
    if (zone === 'garden') { const P = 80, pO2 = 19, pCO2 = 0.1, pH2O = 0.7 * psat(tc); return [P - pO2 - pCO2 - pH2O, pO2, pCO2, pH2O]; }
    const P = 88, pO2 = 0.24 * 88, pCO2 = 0.1, pH2O = 0.42 * psat(tc);
    return [P - pO2 - pCO2 - pH2O, pO2, pCO2, pH2O];
  }
  // Note: FIX-F2: airlocks (hull locks, Hull Access airlock, spindle docking ports): hatch area m², seal perimeter m (1 mm gap when the seal is gone), valve areas m², depress pump intake speed m³/s and rating kW, sequencer host.
  const LOCKS = {
    hull_4: { agg: 'bnd.hull_door_4', cid: 'atm.lock.hull_4', cabin: 'atm.ring.s4', sector: 3, circuit: 'hull', ctl: 'ctl.lifesupport', hatch: 1.5, seal: 5, travel: 5, vent: 0.02, equal: 0.004, Sv: 0.4, kW: 25, label: 'Hull service door 4', title: 'Hull service door 4 (robot airlock)' },
    hull_6: { agg: 'bnd.hull_door_6', cid: 'atm.lock.hull_6', cabin: 'atm.ring.s6', sector: 5, circuit: 'hull', ctl: 'docking.sequencer', hatch: 6, seal: 10, travel: 10, vent: 0.04, equal: 0.01, Sv: 0.6, kW: 40, label: 'Hull access 6', title: 'Hull access 6 · robots / cargo (airlock)' },
    port_a: { agg: 'bnd.port_a', cid: 'atm.lock.port_a', cabin: 'atm.spindle', sector: 'garden', circuit: 'boundaries', ctl: 'docking.sequencer', hatch: 0.5, seal: 2.5, travel: 6, vent: 0.008, equal: 0.002, Sv: 0.12, kW: 8, label: 'Docking port A', title: 'Spindle docking port A (vestibule airlock)' },
    port_b: { agg: 'bnd.port_b', cid: 'atm.lock.port_b', cabin: 'atm.spindle', sector: 'garden', circuit: 'boundaries', ctl: 'docking.sequencer', hatch: 0.5, seal: 2.5, travel: 6, vent: 0.008, equal: 0.002, Sv: 0.12, kW: 8, label: 'Docking port B', title: 'Spindle docking port B (vestibule airlock)' },
  };
  const LOCK_KEYS = Object.keys(LOCKS);
  const LOCK_OF_AGG = {};
  for (const k of LOCK_KEYS) LOCK_OF_AGG[LOCKS[k].agg] = k;
  // Note: gate i sits at chunk 4 + 8i; cell 2k = ring sector k (between gates 2k and 2k+1), cell 2k+1 = lobby of spoke k+1.
  const cellAfterGate = (i) => (i % 2 === 0 ? 'atm.ring.s' + (i / 2 + 1) : 'atm.lobby_' + L6[((i + 1) / 2) % 6]);
  const cellBeforeGate = (i) => cellAfterGate((i + 11) % 12);
  function buildBoundaries() {
    const add = (b) => { b = Object.assign({ leak: 2e-5, force: 1e9, travel: 3, powerKW: 2 }, b); BIDX[b.id] = BNDS.length; BNDS.push(b); return b; };
    for (let i = 0; i < 12; i++) {
      const sec = Math.floor(i / 2), a = cellBeforeGate(i), b = cellAfterGate(i);
      for (let di = 0; di < 3; di++) add({ id: `bnd.gate_${H.C.GATE_TAGS[i]}_door_${di}`, gate: i, part: 'door', a, b, area: 12, leak: 1e-4, travel: 0.6, force: 20000, leafArea: 12, sector: sec, kind: 'door', label: `Gate ${H.C.GATE_NAMES[i]} pedestrian leaves ${['−Y', 'main', '+Y'][di]}` });
      add({ id: `bnd.gate_${H.C.GATE_TAGS[i]}_membrane`, gate: i, part: 'membrane', a, b, area: 3000, leak: 2e-4, travel: 90, force: 150000, leafArea: 3000, sector: sec, kind: 'membrane', powerKW: 15, label: `Gate ${H.C.GATE_NAMES[i]} membrane cassette` });
      add({ id: `bnd.gate_${H.C.GATE_TAGS[i]}_duct`, gate: i, part: 'duct', a, b, area: 20, leak: 1e-4, travel: 10, force: 1e9, sector: sec, kind: 'duct', label: `Gate ${H.C.GATE_NAMES[i]} ventilation damper` });
    }
    for (let k = 0; k < 6; k++) {
      add({ id: `bnd.spoke_${L6[k]}_lower`, a: 'atm.lobby_' + L6[k], b: 'atm.spoke_' + L6[k], area: 60, travel: 6, force: 60000, leafArea: 30, sector: k, kind: 'hatch', label: `Spoke ${L6[k].toUpperCase()} lower pressure door` });
      add({ id: `bnd.kiosk_${L6[k]}`, a: 'atm.spoke_' + L6[k], b: 'atm.garden', area: 8, travel: 4, force: 1e9, sector: 'garden', kind: 'lock', lock: true, label: `Garden kiosk ${L6[k].toUpperCase()} pressure-step lock` });
    }
    add({ id: 'bnd.home_core_portal', a: 'atm.ring.s1', b: 'atm.home_core', area: 40, travel: 8, force: 80000, leafArea: 20, sector: 0, kind: 'hatch', label: 'Home Core descent portal shield door' });
    add({ id: 'bnd.home_core_duct', a: 'atm.ring.s1', b: 'atm.home_core', area: 2, travel: 10, sector: 0, kind: 'duct', label: 'Home Core supply duct damper' });
    add({ id: 'bnd.spindle_pod', a: 'atm.garden', b: 'atm.spindle', area: 6, travel: 4, sector: 'garden', kind: 'lock', lock: true, label: 'Polar pod lock' });
    // Note: FIX-F2: every airlock is its parts: pressure-seated inner and outer hatches (drive opens only below ~3 kPa ΔP), vent valve to space, equalisation valve from the cabin.
    for (const [k, L] of Object.entries(LOCKS)) {
      const base = { sector: L.sector, circuit: L.circuit, lk: k };
      add(Object.assign({ id: L.agg + '_inner', part: 'inner', a: L.cabin, b: L.cid, area: L.hatch, leafArea: L.hatch, leak: 1e-7, sealA: L.seal * 1e-3, travel: L.travel, force: 1000 * L.hatch, kind: 'hatch', powerKW: 0.5, label: L.label + ' inner hatch' }, base));
      add(Object.assign({ id: L.agg + '_outer', part: 'outer', a: L.cid, b: null, vac: true, area: L.hatch, leafArea: L.hatch, leak: 1e-7, sealA: L.seal * 1e-3, travel: L.travel, force: 1000 * L.hatch, kind: 'hatch', powerKW: 0.5, label: L.label + ' outer hatch' }, base));
      add(Object.assign({ id: L.agg + '_vent', part: 'vent', a: L.cid, b: null, vac: true, area: L.vent, leak: 0, travel: 2, force: 1e9, kind: 'valve', noDp: true, powerKW: 0.2, label: L.label + ' vent valve to space' }, base));
      add(Object.assign({ id: L.agg + '_equal', part: 'equal', a: L.cabin, b: L.cid, area: L.equal, leak: 0, travel: 2, force: 1e9, kind: 'valve', noDp: true, powerKW: 0.2, label: L.label + ' equalisation valve' }, base));
    }
    // Note: HAZ-SIM: each fire zone has a self-closing pressure door, an HVAC fire damper (forced exchange Qv when open) and a hull vent valve to vacuum.
    for (const z of ZLIST) {
      const pipe = z.kind === 'pipe';
      z.door = add({ id: `bnd.room.${z.key}_door`, a: z.parent, b: z.cid, area: pipe ? 1.5 : 5, leak: 1e-4, travel: 2, force: 20000, leafArea: pipe ? 1.5 : 5, sector: z.sector, kind: 'door', zone: z.key, label: z.label + (pipe ? ' access hatch' : ' pressure door') }).id;
      z.vent = add({ id: `bnd.room.${z.key}_vent`, a: z.parent, b: z.cid, area: pipe ? 0.5 : 2, leak: 5e-5, travel: 8, force: 1e9, sector: z.sector, kind: 'duct', zone: z.key, hvac: z.Qv, label: z.label + ' HVAC fire damper' }).id;
      z.hullvent = add({ id: `bnd.room.${z.key}_hullvent`, a: z.cid, b: null, vac: true, area: pipe ? 0.15 : 0.4, leak: 0, travel: 6, force: 1e9, sector: z.sector, kind: 'valve', zone: z.key, label: z.label + ' vent valve to space' }).id;
    }
    for (const b of BNDS) if (b.vac) (VAC_OF[b.a] = VAC_OF[b.a] || []).push(b);
  }
  function bndInit(b) {
    // Note: FIX-F2: airlock parts start closed under their sequencer (seq = the sequencer's request).
    if (b.lk) return { pos: 0, req: 0, seq: 0, mode: 'auto', presence: false, cond: 1, jam: false, dp_limit: 2, interlock: true, stall: false, autoClosed: false, cycles: 0 };
    const auto = b.kind === 'door' || b.kind === 'lock';
    if (b.vac) return { pos: 0, req: 0, mode: 'closed', presence: false, cond: 1, jam: false, dp_limit: 2, interlock: true, stall: false, autoClosed: false, cycles: 0, override: false };
    return { pos: auto ? 0 : 1, req: auto ? 0 : 1, mode: 'auto', presence: false, cond: 1, jam: false, dp_limit: 2, interlock: true, stall: false, autoClosed: false, cycles: 0 };
  }
  // Note: open flow area of gate i: stowed membrane leaves the whole arch open; deployed, only the pedestrian leaves and the duct pass air.
  // Note: VAL-INTEGRATOR (perf): gate part ids built once per gate; the per-tick template strings cost ~35 us/tick.
  const GIDS = [];
  const gids = (i) => GIDS[i] || (GIDS[i] = { m: `bnd.gate_${H.C.GATE_TAGS[i]}_membrane`, d: [0, 1, 2].map((di) => `bnd.gate_${H.C.GATE_TAGS[i]}_door_${di}`), du: `bnd.gate_${H.C.GATE_TAGS[i]}_duct` });
  function gateArea(i) {
    const g = gids(i);
    const m = S.bnd[g.m], mb = BNDS[BIDX[g.m]];
    let doors = 0;
    for (let di = 0; di < 3; di++) { const d = S.bnd[g.d[di]], db = BNDS[BIDX[g.d[di]]]; doors += d.pos * db.area + db.leak * (2 - d.cond); }
    const du = S.bnd[g.du], dub = BNDS[BIDX[g.du]];
    return m.pos * mb.area + (1 - m.pos) * doors + mb.leak * (2 - m.cond) + du.pos * dub.area + dub.leak;
  }
  function gateSealed(i) {
    const g = gids(i);
    if (S.bnd[g.m].pos > 0.01 || S.bnd[g.m].cond < 0.9) return false;
    for (let di = 0; di < 3; di++) if (S.bnd[g.d[di]].pos > 0.01) return false;
    return S.bnd[g.du].pos < 0.01;
  }
  function partSealed(id) {
    const b = BNDS[BIDX[id]], s = S.bnd[id];
    if (!b) return false;
    return s.pos < 0.01 && s.cond > 0.9;
  }
  // Note: a flow link between two compartments with an open area (gates aggregate their parts).
  function flowLinks() {
    const out = [];
    for (let i = 0; i < 12; i++) out.push({ a: cellBeforeGate(i), b: cellAfterGate(i), A: gateArea(i), mix: 1 - (gateSealed(i) ? 1 : 0), gate: i });
    const fanQ = hvacFan();
    for (const b of BNDS) {
      if (b.gate !== undefined || b.vac) continue;
      const s = S.bnd[b.id];
      // Note: pressure-step locks pass people by cycling and exchange no bulk air; FIX-F2: airlock parts are ordinary openings (seal gap grows with seal damage).
      const A = b.lock && s.mode !== 'open' ? b.leak : b.lk ? s.pos * b.area + b.leak + (1 - s.cond) * (b.sealA || 0) : s.pos * b.area + b.leak * (2 - s.cond);
      // Note: HAZ-SIM: a zone HVAC damper carries the forced supply/return exchange (Q, m3/s) while open and the fans run.
      out.push(b.hvac ? { a: b.a, b: b.b, A, bnd: b.id, Q: b.hvac * s.pos * fanQ } : { a: b.a, b: b.b, A, bnd: b.id });
    }
    return out;
  }
  // Note: HAZ-SIM: zone HVAC fans follow the ECLSS ventilation state (mixing factor 0.15..1, nominal 0.7).
  function hvacFan() { return sat(S.atmo.fanMix / 0.7); }
  // Note: HAZ-SIM: open area to vacuum of a compartment's hull vent valves (m2).
  const VAC_OF = {};
  function vacArea(cid) {
    const l = VAC_OF[cid];
    if (!l) return 0;
    let a = 0;
    for (const b of l) { const s = S.bnd[b.id]; a += s.pos * b.area; if (b.sealA) a += b.leak + (1 - s.cond) * b.sealA; }
    return a;
  }
  const comp = (id) => S.comp[id];
  function cP(c) { return ((c.n[0] + c.n[1] + c.n[2] + c.n[3] + (c.x ? c.x[0] + c.x[2] : 0)) * RG * c.T) / COMPS[CIDX[c.id]].V / 1000; } // Note: kPa (trace CO and NH3 included).
  function pp(c, i) { return (c.n[i] * RG * c.T) / COMPS[CIDX[c.id]].V / 1000; }
  function atmoTick(dt) {
    const links = flowLinks();
    S.atmo.links = links.length;
    // Note: VAL-DECOMP: per-tick flow ledger for the energy balance (moles in with their temperature, moles out).
    if (!FLOW_IN || FLOW_IN.length !== COMPS.length) { FLOW_IN = new Float64Array(COMPS.length); FLOW_INT = new Float64Array(COMPS.length); FLOW_OUT = new Float64Array(COMPS.length); FLOW_P0 = new Float64Array(COMPS.length); FLOW_PE = new Float64Array(COMPS.length).fill(NaN); }
    FLOW_IN.fill(0); FLOW_INT.fill(0); FLOW_OUT.fill(0);
    for (let ci = 0; ci < COMPS.length; ci++) FLOW_P0[ci] = cP(comp(COMPS[ci].id));
    // Note: bulk pressure-driven flow (orifice) limited to half the equalising transfer, plus fan-driven mixing through open areas.
    const fan = S.atmo.fanMix;
    for (const L of links) {
      if (L.A <= 0) continue;
      const ca = comp(L.a), cb = comp(L.b);
      const Va = COMPS[CIDX[L.a]].V, Vb = COMPS[CIDX[L.b]].V;
      const Pa = cP(ca) * 1000, Pb = cP(cb) * 1000;
      const dP = Pa - Pb;
      const up = dP >= 0 ? ca : cb, dn = dP >= 0 ? cb : ca;
      const ux = up.x, dx = dn.x;
      const nUp = up.n[0] + up.n[1] + up.n[2] + up.n[3] + ux[0] + ux[2];
      if (Math.abs(dP) > 0.01 && nUp > 0) {
        const Mm = (up.n[0] * MW[0] + up.n[1] * MW[1] + up.n[2] * MW[2] + up.n[3] * MW[3] + ux[0] * MWCO + ux[2] * MWNH3) / nUp;
        const rho = (Math.max(Pa, Pb) * Mm) / (RG * up.T);
        const mdot = 0.6 * L.A * Math.sqrt(2 * rho * Math.abs(dP));
        const nEq = Math.abs(dP) / (RG * (ca.T / Va + cb.T / Vb));
        const dn_ = Math.min((mdot / Mm) * dt, 0.5 * nEq);
        const f = dn_ / nUp;
        // Note: SMOKE-LAYER: a layered room gives and takes gas at the opening's height (upper layer above the interface).
        const lr = up.lay || dn.lay ? layLink(L, up, dn, dn_) : null;
        if (!lr) {
          for (let i = 0; i < 4; i++) { const x = up.n[i] * f; up.n[i] -= x; dn.n[i] += x; }
          for (let i = 0; i < 3; i++) { const x = ux[i] * f; ux[i] -= x; dx[i] += x; }
        }
        if (up.fog > 0) { const fk = up.fog * f; up.fog -= fk; dn.fog = fin(dn.fog, 0) + fk; }
        const iu = CIDX[up.id], id = CIDX[dn.id];
        FLOW_OUT[iu] += dn_; FLOW_IN[id] += dn_; FLOW_INT[id] += dn_ * (lr ? lr[7] : up.T);
      }
      // Note: mixing: circulation fans exchange air through open arches (≈400 m³/s at full arch) and doors/ducts; zone HVAC dampers carry their forced flow.
      const Q = Math.min(L.Q !== undefined ? L.Q + fan * 1.5 * L.A * 0.1 : fan * (L.A >= 1000 ? 400 * (L.A / 3000) : 1.5 * L.A), 0.02 * Math.min(Va, Vb) / dt);
      if (Q > 0.01) {
        const fa = (Q * dt) / Va, fb = (Q * dt) / Vb;
        if (ca.lay || cb.lay) layMix(L, ca, cb, fa, fb);
        else {
          for (let i = 0; i < 4; i++) { const xa = ca.n[i] * fa, xb = cb.n[i] * fb; ca.n[i] += xb - xa; cb.n[i] += xa - xb; }
          const xA = ca.x, xB = cb.x;
          for (let i = 0; i < 3; i++) { const xa = xA[i] * fa, xb = xB[i] * fb; xA[i] += xb - xa; xB[i] += xa - xb; }
        }
      }
    }
    // Note: FIX-F2: airlock depress pumps return lock air to the cabin (only while one turns).
    for (let k = 0; k < LOCK_KEYS.length; k++) { const pm = S.locks[LOCK_KEYS[k]].pump; if (pm.actual > 1e-4) lockPumpFlow(LOCK_KEYS[k], pm, dt); }
    // Note: leaks to vacuum: choked flow through seal leakage and breaches.
    let vented = 0;
    for (let ci = 0; ci < COMPS.length; ci++) {
      const c = COMPS[ci], s = comp(c.id);
      const A = S.atmo.leak0[c.id] + s.breach + fin(S.atmo.bsum[c.id], 0) + (VAC_OF[c.id] ? vacArea(c.id) : 0);
      if (A <= 0) continue;
      const P = cP(s) * 1000;
      const mdot = 0.8 * 0.0404 * A * P / Math.sqrt(s.T);
      const x = s.x;
      const nTot = s.n[0] + s.n[1] + s.n[2] + s.n[3] + x[0] + x[2];
      if (!(nTot > 0)) continue;
      const Mm = (s.n[0] * MW[0] + s.n[1] * MW[1] + s.n[2] * MW[2] + s.n[3] * MW[3] + x[0] * MWCO + x[2] * MWNH3) / nTot;
      const out = Math.min((mdot / Mm) * dt, 0.5 * nTot);
      const f = out / nTot;
      if (s.lay) { const r = layTake(s, layVacPhi(s, c.id, A), out, LAY_R), T = S.tox.vented; S.water.ledger.leakedVapour += r[3] * MW[3]; T.co += r[4]; T.soot += r[5]; T.nh3 += r[6]; }
      else {
        S.water.ledger.leakedVapour += s.n[3] * f * MW[3];
        for (let i = 0; i < 4; i++) s.n[i] -= s.n[i] * f;
        if (x[0] + x[1] + x[2] > 0) { const T = S.tox.vented; T.co += x[0] * f; T.soot += x[1] * f; T.nh3 += x[2] * f; for (let i = 0; i < 3; i++) x[i] -= x[i] * f; }
      }
      vented += out * Mm;
      if (c.lk) S.locks[c.lk].ventedKg += out * Mm;
      FLOW_OUT[ci] += out;
      if (s.fog > 0) { const fk = s.fog * f; s.fog -= fk; S.water.ledger.leakedVapour += fk; vented += fk; }
    }
    S.atmo.ventedKg += vented;
    // Note: VAL-DECOMP: energy balance of each volume: gas that leaves makes the rest expand isentropically (T ∝ ρ^(γ−1)); gas that enters brings its enthalpy (cp·T_in, so filling a near-empty room heats it).
    for (let ci = 0; ci < COMPS.length; ci++) {
      const s = comp(COMPS[ci].id), nin = FLOW_IN[ci], nout = FLOW_OUT[ci];
      if (nin + nout > 0) {
        const n1 = s.n[0] + s.n[1] + s.n[2] + s.n[3] + s.x[0] + s.x[2], n0 = n1 + nout - nin, nA = n0 - nout;
        // Note: only changes above 0.1 mK per 0.25 s count (seal leakage, makeup and steady through-flow stay isothermal); the gas step is 1 s, so the limit scales with dt.
        if (n0 > 0 && nA > 0 && (nin + nout) > 4e-7 * dt * n0) {
          const TA = s.T * Math.pow(nA / n0, 0.4);
          let T1 = nin > 0 ? (nA * TA + 1.4 * FLOW_INT[ci]) / (nA + nin) : TA;
          // Note: only the part of this tick's pressure change that persists over the whole cycle counts: gas pushed out by heating (fire, sun) at near-constant pressure is already in the heating model's lumped capacity.
          const P0 = FLOW_P0[ci], P1 = cP(s), Pe = Number.isFinite(FLOW_PE[ci]) ? FLOW_PE[ci] : P0, dq = P0 - P1;
          // Note: SMOKE-LAYER: a layered room heats at constant volume (layer fit), so its whole expansion counts.
          const phi = s.lay ? 1 : Math.abs(dq) > 1e-12 ? clamp((Pe - P1) / dq, 0, 1) : 0;
          T1 = s.T + phi * (T1 - s.T);
          if (Math.abs(T1 - s.T) > 4e-4 * dt) {
            if (!finiteN(s.Te)) s.Te = s.T;
            s.T = Math.max(3, T1); s.dAct = 1;
            if (s.lay) layFlowEnergy(s, Math.pow(nA / n0, 0.4));
          }
        }
      }
      if (s.lay) { s.lay.inN = 0; s.lay.inNT = 0; }
      if (s.Te !== undefined || s.fog > 0) decompThermal(COMPS[ci], s, dt);
      s.dAct = 0;
      FLOW_PE[ci] = cP(s);
    }
  }
  let FLOW_IN = null, FLOW_INT = null, FLOW_OUT = null, FLOW_P0 = null, FLOW_PE = null;
  // Note: VAL-DECOMP: envelope convection (h ≈ 6 W/m²K at cabin density, natural-convection scaling ρ^0.6) returns the gas toward the envelope temperature Te it had before the flow started; vapour above saturation condenses to fog (latent heat back to the gas) and re-evaporates when subsaturated.
  const CV_MOL = 20.8, L_COND = 2.6e6;
  const psatIce = (tc) => 0.61115 * Math.exp((22.452 * tc) / (272.55 + tc));
  const psatAny = (tc) => { const t = Math.max(-120, tc); return t >= 0 ? psat(t) : psatIce(t); };
  function wallAreaOf(c) {
    if (c.wallA) return c.wallA;
    const z = ZBY[c.id];
    // Note: rooms: their envelope (z.UA is 3 W/m²K over it); other volumes: 6·V^(2/3) of shell plus as much again of interior surfaces.
    c.wallA = z ? z.UA / 3 : 12 * Math.pow(c.V, 2 / 3);
    return c.wallA;
  }
  function decompThermal(c, s, dt) {
    const x = s.x, nTot = s.n[0] + s.n[1] + s.n[2] + s.n[3] + x[0] + x[2];
    if (!finiteN(s.Te) && s.Te !== undefined) delete s.Te;
    if (!(nTot > 1e-6)) { if (s.Te !== undefined) { s.T = s.Te; delete s.Te; } return; }
    const Cg = nTot * CV_MOL;
    // Note: a room's envelope sits at its parent's air temperature (the room's own HVAC/envelope exchange in tempTick pulls the same way).
    if (c.room && s.Te !== undefined) s.Te = comp(c.parent).T;
    // Note: SMOKE-LAYER: a layered room's envelope exchange is its lining model.
    if (s.Te !== undefined && !s.lay) {
      const rho = (cP(s) * 1000 * 0.029) / (RG * s.T);
      const hA = 6 * Math.pow(Math.max(1e-6, rho / 1.2), 0.6) * wallAreaOf(c);
      s.T += (s.Te - s.T) * (1 - Math.exp((-hA * dt) / Cg));
    }
    // Note: condensation / evaporation toward saturation (half the imbalance per tick: nucleation in expanding moist air is fast).
    const V = c.V, pv = (s.n[3] * RG * s.T) / V / 1000, ps = psatAny(s.T - K0);
    const fog = fin(s.fog, 0);
    let dMol = 0;
    if (pv > ps * 1.001 && s.Te !== undefined) dMol = (0.5 * (pv - ps) * 1000 * V) / (RG * s.T);
    else if (fog > 0 && pv < ps) dMol = -Math.min(fog / MW[3], (0.5 * (ps - pv) * 1000 * V) / (RG * s.T));
    if (dMol) {
      s.n[3] -= dMol; s.fog = Math.max(0, fog + dMol * MW[3]);
      s.T += (dMol * MW[3] * L_COND) / Cg;
    }
    if (!(s.fog > 1e-9)) s.fog = 0;
    if (s.Te !== undefined && !s.dAct && Math.abs(s.T - s.Te) < 0.02 && !s.fog) delete s.Te;
  }
  // Note: VAL-DECOMP: suspended condensate of a compartment: kg/m³, extinction (Kunkel 1984: β = 144.7·LWC^0.88 km⁻¹, LWC in g/m³) and the 2 % contrast visibility.
  function fogOf(cid) {
    const s = comp(cid), c = COMPS[CIDX[cid]];
    if (!s || !c) return null;
    const kgM3 = fin(s.fog, 0) / c.V, lwc = kgM3 * 1000;
    const beta = lwc > 0 ? (144.7 * Math.pow(lwc, 0.88)) / 1000 : 0;
    return { compartment: cid, kgM3, extinction: beta, visibilityM: beta > 0 ? 3.912 / beta : Infinity, tempC: s.T - K0, pressureKPa: cP(s), densityKgM3: (cP(s) * 1000 * 0.029) / (RG * s.T), envelopeC: s.Te !== undefined ? s.Te - K0 : s.T - K0 };
  }
  // Note: compartments reachable from a unit's compartment through open areas (ducts, arches, doors) within one pressure zone.
  function servedFrom(cid, zone) {
    const seen = new Set([cid]), q = [cid];
    const links = S._links || flowLinks();
    while (q.length) {
      const x = q.shift();
      for (const L of links) {
        if (L.A < 1) continue;
        const o = L.a === x ? L.b : L.b === x ? L.a : null;
        if (!o || seen.has(o) || COMPS[CIDX[o]].zone !== zone) continue;
        seen.add(o); q.push(o);
      }
    }
    return [...seen];
  }
  // Note: ECLSS processing (embedded unit control): N2 and O2 makeup, CO2 removal/return, condensing humidity control; garden zone by ECLSS-A through its dedicated riser.
  const ECLSS = { 'lss.eclss_a': { comp: 'atm.ring.s5', zones: ['ring', 'garden'], kW: 380, co2: 0.25 }, 'lss.eclss_b': { comp: 'atm.home_core', zones: ['ring'], kW: 160, co2: 0.08 } };
  // Note: C12-PLANT-A: physical unit: it processes while commanded (run_request), supplied and intact; each stage acts on its own primitive request (0..1) written by the installed eclss_regulation program.
  const CHX_COIL_C = 7, HUM_KGPS = 10; // Note: condensing-coil surface temperature (unit chiller) and humidifier capacity from the potable tank.
  const ECLSS_STAGES = ['n2', 'o2', 'cap', 'ret', 'chx', 'hum'];
  const eclssReq = (u, garden) => (garden ? u.greq || (u.greq = { n2: 0, o2: 0, cap: 0, ret: 0, chx: 0 }) : u.req || (u.req = { run: false, fan: 0, n2: 0, o2: 0, cap: 0, ret: 0, chx: 0, hum: 0 }));
  function eclssProcessing(id) {
    const u = S.eclss[id], d = REG.get(id);
    return !!(u && eclssReq(u).run && u.cond > 0 && d && d.load && d.load.powered());
  }
  function eclssTick(dt) {
    S._links = flowLinks();
    for (const id of Object.keys(ECLSS)) {
      const E = ECLSS[id], u = S.eclss[id], d = REG.get(id), rq = eclssReq(u);
      const on = eclssProcessing(id);
      u.processing = on;
      const fan = on ? sat(fin(rq.fan, 0)) : 0;
      u.fanActual = fan;
      if (d.load) d.load.setDemand(on ? E.kW * (0.4 + 0.6 * fan ** 3) : 8);
      // Note: unit self-monitor: commanded to run but not processing.
      if (rq.run && !on) raiseOnce('eclss:' + id, 'E-ATM-0307', id, 'not processing'); else clearLatch('eclss:' + id);
      if (!(d.load && d.load.powered())) continue;
      for (const zone of E.zones) {
        const garden = zone === 'garden';
        const list = garden ? ['atm.garden', 'atm.spindle'] : servedFrom(E.comp, 'ring');
        if (!garden) u.served = list;
        let V = 0, nT = 0, n1 = 0, n2 = 0, n3 = 0, TT = 0;
        for (const cid of list) { const c = comp(cid), cc = COMPS[CIDX[cid]]; V += cc.V; nT += c.n[0] + c.n[1] + c.n[2] + c.n[3]; n1 += c.n[1]; n2 += c.n[2]; n3 += c.n[3]; TT += c.T * cc.V; }
        const T = TT / V, P = (nT * RG * T) / V / 1000, pO2 = (n1 * RG * T) / V / 1000, pCO2 = (n2 * RG * T) / V / 1000, pH2O = (n3 * RG * T) / V / 1000;
        // Note: zone sensors of the unit; the inventory references are pressures referred to the zone's nominal temperature, so diurnal warming does not read as gas gained.
        const kT = (garden ? 296.15 : 295.15) / T;
        const zs = { P, o2: pO2 / P, co2: pCO2, rh: pH2O / psat(T - K0), T: T - K0, dryRef: (P - pH2O) * kT, ppo2Ref: pO2 * kT };
        if (garden) u.g = zs; else Object.assign(u, zs);
        if (!on) continue;
        const R = eclssReq(u, garden);
        // Note: makeup is distributed by volume; removal in proportion to each volume's own inventory of that gas (never below zero).
        const tot = [0, n1, n2, n3];
        const add = (i, mol) => {
          for (const cid of list) {
            const c = comp(cid);
            if (mol >= 0 || !(tot[i] > 0)) c.n[i] += (mol * COMPS[CIDX[cid]].V) / V;
            else c.n[i] = Math.max(0, c.n[i] + (mol * c.n[i]) / tot[i]);
          }
        };
        // Note: makeup valves: N2 0.6 kg/s and O2 0.3 kg/s fully open, while their store holds gas.
        const N2S = S.stores2['lss.n2_store'], O2S = S.stores2['lss.o2_store'], BANK = S.stores2['lss.co2_bank'];
        if (R.n2 > 0 && N2S.kg > 0) { const kg = Math.min(sat(R.n2) * 0.6 * dt, N2S.kg); N2S.kg -= kg; add(0, kg / MW[0]); }
        if (R.o2 > 0 && O2S.kg > 0) { const kg = Math.min(sat(R.o2) * 0.3 * dt, O2S.kg); O2S.kg -= kg; add(1, kg / MW[1]); }
        // Note: sorbent beds capture their rated flow at full drive (at most 1 % of the zone CO2 per second); the carbon-bank return valve feeds the same flow back.
        const cap = E.co2 * (garden ? 2 : 1);
        if (R.cap > 0) { const kg = Math.min(cap * sat(R.cap) * dt, n2 * MW[2] * 0.01); add(2, -kg / MW[2]); BANK.kg += kg; u['capKg' + (garden ? 'G' : '')] = kg / dt; } else u['capKg' + (garden ? 'G' : '')] = 0;
        if (R.ret > 0 && BANK.kg > 0) { const kg = Math.min(cap * sat(R.ret) * dt, BANK.kg); add(2, kg / MW[2]); BANK.kg -= kg; }
        // Note: condensing heat exchanger: vapour above the coil saturation condenses in proportion to the airflow drawn across it; condensate to the condensate tank (garden: cap condensers drain into the dew gutters, FIX-F5).
        const pCoil = psat(CHX_COIL_C);
        let chxKg = 0;
        if (R.chx > 0 && pH2O > pCoil) {
          const molExcess = ((pH2O - pCoil) * 1000 * V) / (RG * T);
          const mol = Math.min(molExcess * sat(dt / 1800) * (fan + 0.3) * sat(R.chx), molExcess * 0.5);
          add(3, -mol);
          chxKg = mol * MW[3];
          if (garden) { const Y = S.water.cyc; Y.gutter[0] += chxKg / 2000; Y.gutter[1] += chxKg / 2000; S.water.ledger.dew = fin(S.water.ledger.dew, 0) + chxKg; S.water.ledger.condensed += chxKg; } else { S.water.tanks['water.condensate'].L += chxKg; S.water.ledger.condensed += chxKg; }
        }
        u['chxKg' + (garden ? 'G' : '')] = chxKg / dt;
        if (!garden && R.hum > 0) { const kg = Math.min(sat(R.hum) * HUM_KGPS * dt, S.water.tanks['water.potable'].L * 0.001); S.water.tanks['water.potable'].L -= kg; add(3, kg / MW[3]); S.water.ledger.humidified += kg; }
      }
    }
    S.atmo.fanMix = Math.max(0.15, Math.min(1, fin(S.eclss['lss.eclss_a'].fanActual, 0) + 0.5 * fin(S.eclss['lss.eclss_b'].fanActual, 0)));
    const n2 = S.stores2['lss.n2_store'], o2 = S.stores2['lss.o2_store'];
    if (n2.kg < 0.1 * n2.cap) raiseOnce('n2low', 'E-ATM-0304', 'lss.n2_store', Math.round(n2.kg) + ' kg'); else clearLatch('n2low');
    if (o2.kg < 0.1 * o2.cap) raiseOnce('o2low', 'E-ATM-0304', 'lss.o2_store', Math.round(o2.kg) + ' kg'); else clearLatch('o2low');
  }
  // Note: cabin temperature: HVAC (via loops C/D supply temperature and fans) pulls towards its setpoint; without it air drifts to the free-running temperature.
  function tempTick(dt) {
    const sh = ops.clock.shipHour();
    const day = shipLight(sh) * S.power.sun;
    const fq = hvacFan();
    for (const c of COMPS) {
      const s = comp(c.id);
      // Note: HAZ-SIM: a zone follows its parent air through the HVAC exchange and the envelope (effective heat capacity 3× the air: furnishings and surfaces).
      if (c.room) {
        // Note: SMOKE-LAYER: a layered room exchanges heat through its linings and flows (layerTick, layMix).
        if (s.lay) continue;
        const z = ZBY[c.id], par = comp(z.parent), Q = z.Qv * S.bnd[z.vent].pos * fq;
        const rho = Math.max(0.05, (cP(s) * 1000 * 0.029) / (RG * s.T));
        const Ceff = 3 * 1.2 * c.V * 1005;
        s.T += (((rho * 1005 * Q + z.UA) * (par.T - s.T)) * dt) / Ceff;
        continue;
      }
      // Note: VAL-DECOMP: while a flow transient is anchored to its envelope temperature (decompThermal), the envelope exchange there replaces this relaxation.
      if (s.Te !== undefined) continue;
      const garden = c.env === 'garden';
      const loop = S.thermal[garden ? 'd' : 'c'];
      const fans = S.atmo.fanMix;
      const hvacOk = sat((garden ? 20 : 18) + 6 - loop.Ts) * sat(fans / 0.3) * (loop.flow > 1 ? 1 : 0) * S.hx[garden ? 'd' : 'c'].cond;
      const set = garden ? 21 + 3 * day : 22;
      const free = garden ? 18 + 16 * day : 26 + 10 * day;
      const target = set * hvacOk + free * (1 - hvacOk);
      const tau = c.V > 1e6 ? 6 * 3600 : c.V > 1e5 ? 3600 : 900;
      s.T += ((target + K0 - s.T) * dt) / tau;
    }
  }
  // Note: C12-PLANT-A: the compartment monitors' pressure-rate transmitters (5 s window) are sensors; every boundary decision is an installed program (boundary_control, boundary_part, leak_response).
  function boundaryControl(dt) {
    S.atmo.dpdtAcc += dt;
    if (S.atmo.dpdtAcc >= 5) {
      for (const c of COMPS) { const s = comp(c.id), P = cP(s); s.dpdt = ((P - (s.Pprev === undefined ? P : s.Pprev)) / S.atmo.dpdtAcc) * 60; s.Pprev = P; }
      S.atmo.dpdtAcc = 0;
    }
    // Note: C12-PLANT-A: ΔP switch of each card whose opening is withheld: the edge back within dp_limit (and no conflicting airlock part open) fires DP_OK.
    const BS = bstates();
    for (let i = 0; i < BNDS.length; i++) {
      const s = BS[i];
      if (!s.ilk) { s.dpOk = false; continue; }
      const b = BNDS[i], ok = (b.noDp || Math.abs(dpAcross(b)) <= s.dp_limit) && !lockConflict(b);
      if (ok && !s.dpOk && ops.events && typeof ops.events.fire === 'function') { try { ops.events.fire(b.id, 'DP_OK', {}, { source: b.id, local: true }); } catch (e) { H.warn('plant: DP_OK ' + b.id + ' ' + e.message); } }
      s.dpOk = ok;
    }
  }
  // Note: the faster pressure fall of the two sides of a boundary, from monitors that have supply (kPa/min).
  function sideLeakRate(b) {
    let r = 0;
    for (const cid of [b.a, b.b]) { if (!cid || COMPS[CIDX[cid]].lk) continue; const d = REG.get(cid); if (d && d.load && !d.load.powered()) continue; const x = fin(comp(cid).dpdt, 0); if (x < r) r = x; }
    return r;
  }
  function setLeakAlarm(cid, v) {
    const s = comp(cid);
    if (v && !s.leakAlarm) raiseOnce('rapid:' + cid, 'E-ATM-0305', cid, fin(s.dpdt, 0).toFixed(2) + ' kPa/min');
    if (!v && s.leakAlarm) clearLatch('rapid:' + cid);
    s.leakAlarm = !!v;
  }
  // Note: interlock_held register of a boundary card: each TRUE write stamps the hold (pending open commands fail on it), a rising edge reports E-BND-0402 with the reason.
  function setIlkHeld(b, s, v, why) {
    if (v) {
      s.ilkT = ops.clock.t;
      if (!s.ilk) { s.ilkWhy = why || (lockConflict(b) ? 'a conflicting hatch or valve of the airlock is not closed' : 'ΔP ' + Math.abs(dpAcross(b)).toFixed(2) + ' kPa > dp_limit ' + s.dp_limit + ' kPa'); raiseOnce('ilkhold:' + b.id, 'E-BND-0402', b.id, s.ilkWhy); }
    } else if (s.ilk) clearLatch('ilkhold:' + b.id);
    s.ilk = !!v;
  }
  // Note: airlock parts: a conflicting hatch or valve of the same lock is not closed (limit-switch chain).
  function lockConflict(b) {
    if (!b.lk) return false;
    for (const p of LOCK_ILK[b.part]) { const o = S.bnd[LOCKS[b.lk].agg + '_' + p]; if (o && o.pos > 0.01) return true; }
    return false;
  }
  function dpAcross(b) { return cP(comp(b.a)) - (b.vac ? 0 : cP(comp(b.b))); }
  // Note: software interlock of an opening boundary: ΔP limit (not on valves made to open against pressure); FIX-F2 airlock parts also need the opposite hatch and the conflicting valve closed.
  const LOCK_ILK = { inner: ['outer', 'vent'], outer: ['inner', 'equal'], vent: ['inner', 'equal'], equal: ['outer', 'vent'] };
  function ilkWhy(b, s) {
    if (!b.noDp) { const dp = Math.abs(dpAcross(b)); if (dp > s.dp_limit) return `ΔP ${dp.toFixed(2)} kPa > dp_limit ${s.dp_limit} kPa`; }
    if (b.lk) for (const p of LOCK_ILK[b.part]) { const o = S.bnd[LOCKS[b.lk].agg + '_' + p]; if (o && o.pos > 0.01) return LOCKS[b.lk].agg + '_' + p + ' not closed (' + Math.round(o.pos * 100) + ' %)'; }
    return null;
  }
  function bndPowered(b) { const d = REG.get(b.id); return d && d.load ? d.load.powered() : true; }
  // Note: F3 supply identity of an unpowered part: its circuit, feeder breaker (with state and where its control is) and the first missing link, read from the real power model.
  function supplyOf(id) {
    const L = S.loads[id], c = L && S.circuits[L.circuit];
    if (!c) return null;
    const f = feederOf(L.circuit), st = brk(f).state, loc = ops.equip.get(f);
    const sev = !!(S.cables[L.circuit] && S.cables[L.circuit].severed), dead = !busEnergised(c.source);
    const why = sev ? 'conductor severed' : st !== 'closed' ? 'breaker ' + st : dead ? 'bus ' + c.source + ' not energised' : L.shed ? 'load shed' : 'no supply';
    // Note: short panel text of the computed cause (a closed breaker is not blamed when the bus is dead or the load shed).
    const causeText = sev ? 'CABLE SEVERED' : st !== 'closed' ? 'BREAKER ' + String(st).toUpperCase() : dead ? 'BUS ' + String(c.source).split('.').pop().toUpperCase() + ' DEAD' : L.shed ? 'LOAD SHED' : 'NO SUPPLY';
    // Note: CB-at comes from the breaker's own registered control (close pushbutton first), not from a power terminal.
    let ctl = null;
    try {
      const own = ops.controls.list((d) => String(d.id).startsWith(f + '.')).sort((a, b) => (/close/.test(b.id) ? 1 : 0) - (/close/.test(a.id) ? 1 : 0))[0];
      const at = own && own.location;
      if (at) ctl = { id: own.id, station: own.station || null, room: String(at.room || '').split(' · ')[0], area: at.area || null, sector: Number(String(own.bus || '').replace(/\D+/g, '')) || null };
    } catch (e) { ctl = null; }
    return { circuit: L.circuit, breaker: f, breakerState: st, bus: c.source, cause: why, causeText, area: loc && loc.location ? loc.location.area : null, room: loc && loc.location ? loc.location.room : null, control: ctl };
  }
  // Note: FINAL-INT: boundary states aligned with BNDS for the per-tick loops, rebuilt when the state or the table is replaced.
  let bstC = null;
  function bstates() {
    if (bstC !== null && bstC.S === S && bstC.bnd === S.bnd && bstC.n === BNDS.length) return bstC.a;
    const a = new Array(BNDS.length);
    for (let i = 0; i < BNDS.length; i++) a[i] = S.bnd[BNDS[i].id];
    bstC = { S, bnd: S.bnd, n: BNDS.length, a };
    return a;
  }
  // Note: C12-PLANT-A: fire damper release wiring: the panel's zone relay (vent_stopped latched by fire_detection) lets the spring-return actuators of that zone's ventilation openings close, independent of the data network.
  let relC = null, detGen = 0;
  // Note: rebuilt when the table, the fire state or its set of detector zones changes (zones appear with their first sample; detGen counts them).
  function fireRelMap() {
    const D = S.fire.det, nd = detGen;
    if (relC === null || relC.n !== BNDS.length || relC.D !== D || relC.nd !== nd) {
      const m = new Array(BNDS.length).fill(null);
      for (const cid of Object.keys(D)) for (const id of ventParts(cid)) { const k = BIDX[id]; if (k !== undefined) (m[k] || (m[k] = [])).push(cid); }
      relC = { n: BNDS.length, D, nd, m };
    }
  }
  function fireRelease(i) {
    const rc = relC.m[i];
    if (!rc) return false;
    for (const cid of rc) { const d = S.fire.det[cid]; if (d && d.ventStopped && panelAlive()) return true; }
    return false;
  }
  // ---- G16: battery-backed gate emergency release (E-018). The unit drives the main pedestrian leaf of a gate from its own battery, independent of the gate breaker, bus and every program.
  // Note: hardware constants of the unit; the pressure threshold is fixed here and is NOT the program-writable dp_limit, so no program can weaken the interlock or disable the release.
  const REL = { cycles: 3, holdS: 120, dpKPa: 2, rechargeS: 600 };
  // Note: the gate count of the release units comes from the gate table, never a literal.
  const NG = H.C.GATE_TAGS.length;
  const relLeafId = (i) => gids(i).d[1];
  let relIdx = null;
  // Note: gate index of a BNDS slot that is a release leaf, else -1.
  function relOf(k) {
    if (relIdx === null || relIdx.n !== BNDS.length) {
      const m = new Array(BNDS.length).fill(-1);
      for (let i = 0; i < NG; i++) { const k2 = BIDX[relLeafId(i)]; if (k2 !== undefined) m[k2] = i; }
      relIdx = { n: BNDS.length, m };
    }
    return relIdx.m[k];
  }
  // Note: a hold exists only while a release cycle runs; the clock starts negative (opening pre-roll), so a bare hold time can never stand for "no hold".
  const relHeld = (g, t) => !!g.cyc && g.hold > t;
  const relCycles = (i) => Math.floor(S.grel[i].ch * REL.cycles + 1e-6);
  // Note: E-026: the battery pays for leaf travel only. One full open plus one full close on the battery is one cycle, so a press that moves nothing, or a leaf the live circuit drives, costs nothing.
  const relTravelCost = (travel) => travel / (2 * REL.cycles);
  // Note: travel the battery would still have to do for a cycle started now: none while the circuit drives the leaf, else the rest of the opening plus the closing.
  function relProjected(i) {
    const leaf = relLeafId(i);
    return bndPowered(BNDS[BIDX[leaf]]) ? 0 : relTravelCost((1 - clamp(S.bnd[leaf].pos, 0, 1)) + 1);
  }
  // Note: real isolation stays in force: a deployed membrane, a pressure difference above the threshold, a jam or damage refuse; the battery test applies only when the battery would have to move the leaf.
  function relRefusal(i, held) {
    const leaf = relLeafId(i), b = BNDS[BIDX[leaf]], s = S.bnd[leaf], m = S.bnd[gids(i).m];
    if (m.pos < 0.98) return ['E-BND-0412', 'Membrane deployed'];
    const dp = Math.abs(dpAcross(b));
    if (dp > REL.dpKPa) return ['E-BND-0411', 'Pressure difference ' + dp.toFixed(1) + ' kPa above ' + REL.dpKPa.toFixed(1) + ' kPa'];
    if (s.jam) return ['E-BND-0413', 'Leaf jammed'];
    if (s.cond <= 0.05) return ['E-BND-0413', 'Leaf damaged'];
    if (!held && !bndPowered(b) && s.pos < 0.999 && relCycles(i) < 1) return ['E-BND-0410', 'Battery depleted'];
    return null;
  }
  // Note: the press of a release control on face a or b: a native handler (not a program) calls this; returns an event-handler result.
  function gateRelease(i, face) {
    const g = S.grel[i], t = ops.clock.t, held = relHeld(g, t), why = relRefusal(i, held);
    if (why) { g.last = { t, face, ok: false, code: why[0], text: why[1] }; return { ok: false, code: why[0], note: why[1] }; }
    // Note: E-026: a press re-arms the hold at no cost, a running hold is never shortened here, and the charge is spent later by the leaf travel itself (boundaryTick).
    g.hold = Math.max(g.hold, t + REL.holdS); g.cyc = true;
    if (!held) g.n++;
    const open = S.bnd[relLeafId(i)].pos >= 0.999, left = Math.max(0, Math.floor((g.ch - relProjected(i)) * REL.cycles + 1e-6));
    const word = held ? 'hold restarted' : open ? 'leaf already open' : 'leaf released';
    g.last = { t, face, ok: true, code: null, text: word };
    return { ok: true, note: word + ', held open ' + REL.holdS + ' s, ' + left + ' of ' + REL.cycles + ' cycles left' };
  }
  function relView(i) {
    const g = S.grel[i], t = ops.clock.t, cy = relCycles(i), pw = bndPowered(BNDS[BIDX[relLeafId(i)]]);
    return { supplied: !!pw, charge: 100 * g.ch, cycles: cy, capacity: REL.cycles, state: g.cyc ? 'released' : cy < 1 ? 'depleted' : g.ch < 1 - 1e-6 && pw ? 'charging' : 'ready', holdLeft: relHeld(g, t) ? Math.max(0, g.hold - t) : 0, holdS: REL.holdS, dpKPa: REL.dpKPa, uses: g.n, last: g.last ? Object.assign({}, g.last) : null, refusal: relRefusal(i, relHeld(g, t)), leaf: relLeafId(i) };
  }
  // Note: recharge from the gate circuit (one cycle per rechargeS) while the leaf drive is supplied.
  function releaseTick(dt) {
    for (let i = 0; i < NG; i++) {
      const g = S.grel[i];
      if (g.ch < 1 && bndPowered(BNDS[BIDX[relLeafId(i)]])) g.ch = Math.min(1, g.ch + dt / (REL.rechargeS * REL.cycles));
    }
  }
  function boundaryTick(dt) {
    const BS = bstates();
    fireRelMap();
    releaseTick(dt);
    for (let i = 0; i < BNDS.length; i++) {
      const b = BNDS[i], s = BS[i];
      let target = fireRelease(i) ? 0 : s.req, batt = false;
      // Note: G16: while a release cycle runs, the unit's battery drives the leaf open for the hold time, then back to the position the normal policy asks; the cycle ends there.
      const rg = relOf(i);
      if (rg >= 0 && S.grel[rg].cyc) {
        const gr = S.grel[rg];
        // Warning: E-026: a running hold is not abortable; no request, mode, interlock or fire policy lowers the target until the hold ends.
        if (gr.hold > ops.clock.t) { target = 1; batt = true; } else if (Math.abs(s.pos - target) < 1e-4 || s.jam || s.cond <= 0.05 || (gr.ch <= 1e-12 && !bndPowered(b))) gr.cyc = false; else batt = true;
      }
      if (Math.abs(target - s.pos) < 1e-4) {
        s.pos = target; s.stall = false;
        continue;
      }
      const powered = bndPowered(b);
      s.powered = powered;
      if ((!powered && !batt) || s.jam || s.cond <= 0.05) { s.stall = true; continue; }
      // Note: drive force limit (physical) against the pressure load on the leaf.
      const dp = Math.abs(dpAcross(b)) * 1000;
      if (b.leafArea && dp * (b.kind === 'membrane' ? b.leafArea : b.leafArea * 0.3) > b.force) { s.stall = true; continue; }
      const v = dt / b.travel, to = target > s.pos ? Math.min(target, s.pos + v) : Math.max(target, s.pos - v);
      // Note: E-026: the battery pays for the travel it drives (not for a stalled or circuit-driven leaf); an empty battery stalls the leaf where it is.
      if (batt && !powered && rg >= 0) {
        const gr = S.grel[rg];
        if (gr.ch <= 1e-12) { s.stall = true; continue; }
        gr.ch = Math.max(0, gr.ch - relTravelCost(Math.abs(to - s.pos)));
      }
      s.stall = false;
      s.pos = to;
    }
  }
  JOBS.bnd_move = (j) => {
    const b = BNDS[BIDX[j.id]], s = S.bnd[j.id];
    if (!b) { endJob(j, { status: 'failed', error: { code: 'R-DEV-0009', detail: 'no boundary' } }); return; }
    const target = j.target;
    if (Math.abs(s.pos - target) < 1e-3) {
      if (target === 0 && s.cond < 0.9) { endJob(j, { status: 'failed', error: { code: 'E-BND-0404', detail: j.id + ' closed, seal not holding' } }); raiseOnce('seal:' + j.id, 'E-BND-0404', j.id, 'seal damaged'); return; }
      endJob(j, { status: 'done', note: j.id + (target ? ' open' : ' closed') });
      return;
    }
    // Note: C12-PLANT-A: the operation writes the mode register; the installed boundary program then requests the drive or holds it on its software interlock.
    if (target && fin(s.ilkT, -1) >= j.t0) { endJob(j, { status: 'failed', error: { code: 'E-BND-0402', detail: j.id + ' held by the software interlock at ' + Math.round(s.pos * 100) + ' %' + (s.ilkWhy ? ': ' + s.ilkWhy : '') } }); return; }
    if (s.mode !== (target ? 'open' : 'closed')) { endJob(j, { status: 'failed', error: { code: 'E-BND-0401', detail: 'superseded by another command (mode ' + s.mode + ')' } }); return; }
    const el = ops.clock.t - j.t0;
    if (s.stall && el > 5 && s.req === target) {
      const pw = bndPowered(b);
      const code = !pw ? 'E-BND-0403' : 'E-BND-0401';
      raiseOnce('stall:' + j.id + ':' + j.op, code, j.id, 'position ' + Math.round(s.pos * 100) + ' %');
      endJob(j, { status: 'failed', error: { code, detail: j.id + (pw ? ' stalled' : ' has no supply') + ' at ' + Math.round(s.pos * 100) + ' %' } });
      return;
    }
    if (el > b.travel * 3 + 16) endJob(j, { status: 'failed', error: { code: 'E-BND-0405', detail: 'motion timeout' } });
  };
  // Note: C12-PLANT-A: card members of a gate arch or airlock aggregate, summarised over its parts (writes go to every part).
  function aggCard(parts) {
    const any = (f) => parts.some((p) => f(S.bnd[p], BNDS[BIDX[p]]));
    return {
      obs: {
        presence: () => any((s) => !!s.presence), dp_abs: () => Math.max(...parts.map((p) => Math.abs(dpAcross(BNDS[BIDX[p]])))), conflict_open: () => false,
        stalled: () => any((s) => !!s.stall), powered: () => parts.every((p) => bndPowered(BNDS[BIDX[p]])), side_leak_rate: () => Math.min(...parts.map((p) => sideLeakRate(BNDS[BIDX[p]]))),
        auto_policy: () => 'aggregate', dp_interlock: () => true,
      },
      settings: {
        hold: { get: () => any((s) => !!s.autoClosed), set: (v, o) => { for (const p of parts) bndReg(p, { autoClosed: !!v }, o); } },
        interlock_held: { get: () => any((s) => !!s.ilk), set: (v) => { for (const p of parts) setIlkHeld(BNDS[BIDX[p]], S.bnd[p], !!v, null); } },
        override: { get: () => any((s) => !!s.override), set: (v, o) => { for (const p of parts) bndReg(p, { override: !!v }, o); } },
      },
    };
  }
  // Note: C12-PLANT-A: writes registers of a boundary card; a change fires the card's CHANGED event (the installed boundary_part program acts on it).
  function bndReg(id, patch, op) {
    const s = S.bnd[id];
    if (!s) return;
    let ch = false;
    for (const k in patch) if (s[k] !== patch[k]) { s[k] = patch[k]; ch = true; }
    if (!ch || !ops.events || typeof ops.events.fire !== 'function') return;
    const og = (op && op.origin) || {};
    try { ops.events.fire(id, 'CHANGED', {}, { source: id, event: og.event, program: og.program, run: og.run, host: og.host }); } catch (e) { H.warn('plant: CHANGED ' + id + ' ' + e.message); }
  }
  // Note: C12-PLANT-A: open/close write the local card's mode register (and clear its hold); the boundary program moves the part.
  function commandBoundary(id, open, o) {
    const b = BNDS[BIDX[id]];
    if (!b) { if (o) reject(o, 'R-DEV-0009', 'no boundary ' + id); return false; }
    bndReg(id, { mode: open ? 'open' : 'closed', autoClosed: false }, o);
    if (o) startJob(o, 'bnd_move', { id, target: open ? 1 : 0 });
    return true;
  }

  // ---- FIX-F2: airlock sequencer and depress pumps (review F2)
  // Note: the sequencer only requests its parts (s.seq); interlocks, drive force, supply and seals decide what actually moves.
  const LOCK_PARTS = ['inner', 'outer', 'vent', 'equal'];
  const LOCK_CODE = { seal: 'E-BND-0404', interlock: 'E-BND-0402', supply: 'E-BND-0403', timeout: 'E-BND-0405', stall: 'E-BND-0401', manual: 'E-BND-0401', pump: 'E-BND-0401', vent: 'E-BND-0401', source: 'E-BND-0401', busy: 'E-BND-0401', unknown: 'R-DEV-0009', state: 'E-BND-0401' };
  const lockPart = (k, p) => LOCKS[k].agg + '_' + p;
  const lockP = (L) => cP(comp(L.cid));
  // Note: lock state follows the gas actually in the lock volume.
  function lockState(k) {
    const L = LOCKS[k];
    if (S.locks[k].seq || lockActive(k)) return 'cycling';
    const p = lockP(L);
    if (p < 1) return 'vented';
    return Math.abs(cP(comp(L.cabin)) - p) < 2 ? 'pressurised' : 'partial';
  }
  // Note: C12-PLANT-A: the active execution of the installed airlock program of lock k ({run, to, passage}) or null; a finished one leaves its outcome in S.locks[k].last (cached per tick).
  const LOCK_ACT = { tick: -1, m: {} };
  function lockActive(k) {
    if (LOCK_ACT.tick === ops.clock.tick && k in LOCK_ACT.m) return LOCK_ACT.m[k];
    if (LOCK_ACT.tick !== ops.clock.tick) { LOCK_ACT.tick = ops.clock.tick; LOCK_ACT.m = {}; }
    const st = S.locks[k], pid = 'plant.airlock_cycle';
    let act = null;
    const R0 = st.prun && ops.runs && ops.runs.get ? ops.runs.get(st.prun.run) : null;
    if (R0 && (R0.status === 'running' || R0.status === 'waiting')) act = st.prun;
    else {
      if (st.prun && !st.prun.end) {
        const pr = st.prun, rep = ops.diag.log((d) => d.run === pr.run && /^E-/.test(d.code)), bad = rep.length ? rep[rep.length - 1] : null;
        const ok = !!R0 && R0.status === 'done' && !bad && st.cycleOk !== false;
        pr.end = true;
        st.last = { id: pr.run, to: pr.to, passage: pr.passage, ok, kind: ok ? null : bad ? 'program' : 'state', code: ok ? null : bad ? bad.code : (R0 && R0.diag && R0.diag.code) || 'E-BND-0401', detail: ok ? null : bad ? bad.detail : R0 ? R0.status : 'run lost', t: ops.clock.t };
        if (ok) st.cycles = (st.cycles || 0) + 1;
      }
      if (aLive(pid) && ops.runs && ops.runs.list) {
        const refOf = (x) => (x && typeof x === 'object' ? x.ref : x);
        const R = ops.runs.list({ program: pid, limit: 16 }).find((r) => (r.status === 'running' || r.status === 'waiting') && refOf((r.args || {}).lock) === LOCKS[k].agg);
        if (R) { const a = R.args || {}; act = st.prun = { run: R.id, to: a.to || 'toggle', passage: !!a.passage, t0: R.started }; }
      }
    }
    LOCK_ACT.m[k] = act;
    return act;
  }
  // Note: C12-PLANT-A: docking and passage requests start the installed airlock program; without it there is no sequencer.
  function lockCycle(k, to, o) {
    if (S && LOCKS[k] && aLive('plant.airlock_cycle')) return lockCycleProg(k, to, o);
    if (!LOCKS[k] || !S || (to !== 'vented' && to !== 'pressurised')) return { ok: false, kind: 'unknown', why: 'unknown airlock or state ' + k + ' → ' + to };
    return { ok: false, kind: 'busy', why: 'no installed airlock program plant.airlock_cycle on ctl.lifesupport' };
  }
  function lockEnd(k, kind, detail) {
    const st = S.locks[k], q = st.seq;
    st.pump.cmd = 0;
    if (kind) { for (const p of ['vent', 'equal']) S.bnd[lockPart(k, p)].seq = 0; raiseOnce('lock:' + q.id, LOCK_CODE[kind], LOCKS[k].agg, detail); }
    else st.cycles = (st.cycles || 0) + 1;
    st.last = { id: q.id, to: q.to, passage: q.passage, ok: !kind, kind: kind || null, detail: detail || null, t: ops.clock.t };
    st.seq = null;
  }
  // Note: depress pump drive: the sequencer commands it during a sequence, otherwise its local speed request applies; isothermal compression work sets the electrical demand (efficiency 0.5, speed limited by the rating).
  function lockTick(dt) {
    for (const k of LOCK_KEYS) {
      const st = S.locks[k], pm = st.pump;
      // Note: C12-PLANT-A: a pre-§12 native sequence from an old save ends here; the installed airlock program is the only sequencer.
      if (st.seq) lockEnd(k, 'state', 'sequence ' + st.seq.id + ' ended: the installed airlock program sequences this lock');
      if (pm.actual === 0 && !((pm.refSel === 'local' ? fin(pm.hand, 0) : pm.local) > 0)) continue;
      const L = LOCKS[k], d = REG.get(L.agg + '_pump'), pw = d.load.powered();
      const cmd = pm.stopped || !pw || pm.cond <= 0 ? 0 : (pm.refSel === 'local' ? fin(pm.hand, 0) : pm.local) / 100;
      pm.actual += (cmd - pm.actual) * (1 - Math.exp(-dt / 3));
      if (cmd === 0 && pm.actual < 1e-3) pm.actual = 0;
      const Pl = lockP(L), Pc = cP(comp(L.cabin));
      const W = L.Sv * pm.actual * Pl * 1000 * Math.log(Math.max(1, Pc / Math.max(Pl, 0.01))) / 0.5;
      pm.f = W > L.kW * 1000 ? (L.kW * 1000) / W : 1;
      d.load.setDemand(pm.actual > 0 ? Math.min(L.kW, W / 1000) + 0.05 * L.kW * pm.actual : 0.02);
    }
  }
  // Note: gas moved by a depress pump from the lock volume into its cabin (atmoTick, only while a pump turns); discharge is aftercooled to cabin temperature.
  function lockPumpFlow(k, pm, dt) {
    const L = LOCKS[k], a = comp(L.cid), c = comp(L.cabin);
    const nA = a.n[0] + a.n[1] + a.n[2] + a.n[3] + a.x[0] + a.x[2];
    if (!(nA > 0)) return;
    const dn = Math.min((pm.actual * fin(pm.f, 1) * L.Sv * cP(a) * 1000 * dt) / (RG * a.T), 0.5 * nA), f = dn / nA;
    let kg = 0;
    for (let i = 0; i < 4; i++) { const x = a.n[i] * f; a.n[i] -= x; c.n[i] += x; kg += x * MW[i]; }
    const xm = [MWCO, 1, MWNH3];
    for (let i = 0; i < 3; i++) { const x = a.x[i] * f; a.x[i] -= x; c.x[i] += x; kg += x * xm[i]; }
    if (a.fog > 0) { const fk = a.fog * f; a.fog -= fk; c.fog = fin(c.fog, 0) + fk; kg += fk; }
    const ia = CIDX[L.cid], ic = CIDX[L.cabin];
    FLOW_OUT[ia] += dn; FLOW_IN[ic] += dn; FLOW_INT[ic] += dn * c.T;
    S.locks[k].pumpedKg += kg;
  }
  // Note: invoke arguments of lock k (durations as quantities).
  function lockArgs(k) { const a = lockOperands(k); a.travel = ops.qty('DURATION', a.travel, 's'); a.pump_limit = ops.qty('DURATION', a.pump_limit, 's'); return a; }
  // Note: C12-PLANT-A: start the installed airlock program (the documented entry of docking and passage requests); same joined/busy answers as before.
  function lockCycleProg(k, to, o) {
    o = o || {};
    const st = S.locks[k];
    if (to !== 'vented' && to !== 'pressurised') return { ok: false, kind: 'unknown', why: 'unknown airlock state ' + to };
    const passage = !!o.passage, act = lockActive(k);
    if (act) return act.to === to && !!act.passage === passage ? { ok: true, id: act.run, joined: true } : { ok: false, kind: 'busy', why: 'sequence ' + act.run + ' in progress (to ' + act.to + ')' };
    const r = ops.prog.invoke('plant.airlock_cycle', { args: Object.assign(lockArgs(k), { to, passage }), ctx: { source: o.owner || o.source || LOCKS[k].agg, device: LOCKS[k].agg, program: o.program || null, run: o.run || null, event: o.event || null }, name: 'CYCLE', by: o.owner || LOCKS[k].agg, policy: 'BUSY' });
    if (!r.ok || !r.runId) return { ok: false, kind: r.code === 'R-HOST-0001' ? 'supply' : 'busy', why: r.note || r.code || 'not started' };
    st.prun = { run: r.runId, to, passage, t0: ops.clock.t, owner: o.owner || null };
    LOCK_ACT.tick = -1;
    return { ok: true, id: r.runId };
  }
  function lockView(k) {
    const L = LOCKS[k], st = S.locks[k], q = st.seq, b = (p) => S.bnd[lockPart(k, p)];
    const parts = LOCK_PARTS.map((p) => b(p));
    const pw = LOCK_PARTS.some((p) => bndPowered(BNDS[BIDX[lockPart(k, p)]]));
    // Note: C12-PLANT-A: an active airlock program execution reports like the sequencer (run id, its step).
    const pa = q ? null : lockActive(k), R = pa && ops.runs && ops.runs.get ? ops.runs.get(pa.run) : null;
    if (pa) return Object.assign(lockViewBase(k, L, st, b, parts, pw), { cycling: true, seqId: pa.run, stepIndex: R && R.step ? +R.step : 0, steps: 0, to: pa.to, passage: !!pa.passage, step: R && R.step ? 'step ' + String(R.step).padStart(3, '0') : null, paused: !!R && R.status === 'waiting' && !ops.equip.alive(L.ctl), requested: pa.to === 'vented' && pa.passage ? 1 : 0, mode: pa.passage && pa.to === 'vented' ? 'open' : 'closed' });
    return Object.assign(lockViewBase(k, L, st, b, parts, pw), {
      cycling: !!q, seqId: q ? q.id : null, stepIndex: q ? q.i : 0, steps: q ? q.steps.length : 0, to: q ? q.to : null, passage: q ? !!q.passage : false, step: q ? (q.steps[q.i] || []).slice(0, 2).join(' ') : null, paused: q ? !!q.paused : false,
      requested: q ? (q.to === 'vented' && q.passage ? 1 : 0) : b('outer').req, mode: q ? (q.passage && q.to === 'vented' ? 'open' : 'closed') : 'auto',
    });
  }
  function lockViewBase(k, L, st, b, parts, pw) {
    return {
      id: L.agg, lock: k, state: lockState(k),
      pressureKPa: lockP(L), cabinKPa: cP(comp(L.cabin)), pumping: st.pump.actual > 0.05, pump: st.pump.actual, pumpedKg: st.pumpedKg, ventedKg: st.ventedKg, cycles: st.cycles || 0, last: st.last ? Object.assign({}, st.last) : null,
      position: b('outer').pos, sealed: partSealed(lockPart(k, 'inner')) && partSealed(lockPart(k, 'outer')),
      seal: b('outer').cond, innerSeal: b('inner').cond, blocked: parts.some((s) => s.stall || s.jam) || !pw, powered: pw, operable: ops.equip.alive(L.agg),
      inner: b('inner').pos, outer: b('outer').pos, vent: b('vent').pos, equal: b('equal').pos,
    };
  }
  function lockAggCmd(k, to, o) {
    const r = lockCycle(k, to, { passage: true, owner: o ? o.id : null });
    if (!r.ok) { if (o) { if (r.already) ops.op.update(o, { status: 'done', note: r.why }); else reject(o, LOCK_CODE[r.kind] || 'E-BND-0401', r.why); } return; }
    if (o) startJob(o, 'lock_cycle', { k, cyc: r.id });
  }
  JOBS.lockpump_state = (j) => {
    const p = S.locks[j.k].pump;
    if (j.run ? !p.stopped && p.cond > 0 && REG.get(LOCKS[j.k].agg + '_pump').load.powered() : p.actual < 0.02) { endJob(j, { status: 'done', note: LOCKS[j.k].agg + '_pump ' + (j.run ? 'released (runs on its sequencer or local speed request)' : 'stopped') }); return; }
    if (ops.clock.t - j.t0 > 60) endJob(j, { status: 'failed', error: { code: 'E-BND-0401', detail: LOCKS[j.k].agg + '_pump did not reach ' + (j.run ? 'ready' : 'stopped') } });
  };
  JOBS.lock_cycle = (j) => {
    const st = S.locks[j.k];
    if (st.seq && st.seq.id === j.cyc) return;
    const act = lockActive(j.k);
    if (act && act.run === j.cyc) return;
    const l = st.last;
    if (l && l.id === j.cyc) endJob(j, l.ok ? { status: 'done', progress: 1, note: LOCKS[j.k].agg + (l.to === 'vented' ? ' vented, outer hatch open' : ' pressurised, hatches closed') } : { status: 'failed', error: { code: l.code || LOCK_CODE[l.kind] || 'E-BND-0401', detail: l.detail } });
    else endJob(j, { status: 'failed', error: { code: 'E-BND-0401', detail: 'sequence ' + j.cyc + ' superseded' } });
  };

  // ================================================================ C12-PLANT-A: installed programs of atmosphere, boundaries, airlocks, fire response and water plant (spec §12)
  // Note: native code keeps gas physics, drive physics, sensors and the controller-card registers; the decisions are the installed programs in A_PROGS, run by LANG on their host controllers.
  const A_LIVE = { tick: -1, m: new Map() };
  // Note: true while LANG runs the installed program pid (controllers: executing on its host; others: installed); the matching HACK-marked native copy runs only otherwise.
  function aLive(pid) {
    const tk = ops.clock.tick;
    if (A_LIVE.tick !== tk) { A_LIVE.tick = tk; A_LIVE.m.clear(); }
    let v = A_LIVE.m.get(pid);
    if (v !== undefined) return v;
    v = false;
    try {
      // Note: FINAL-INT: an installed revision is what get(pid).active and lang.controllers() both test; activeRev skips building their views.
      const P = ops.prog;
      v = !!(P && typeof P.activeRev === 'function' && P.activeRev(pid) !== null);
    } catch (e) { v = false; }
    A_LIVE.m.set(pid, v);
    return v;
  }
  // Note: stage primitives of an ECLSS unit (fans, makeup valves, CO2 bed and return valve, condensing HX, humidifier; ECLSS-A also its garden riser stages); powered and alive with their unit.
  function eclssStageDevices(id, E, c) {
    const u = () => S.eclss[id], unitAlive = () => ops.equip.alive(id);
    const room = id === 'lss.eclss_a' ? 'ECLSS-A · Air Revitalization' : 'Home Core · Haven A';
    const frac = (garden, k) => ({ get: () => 100 * fin(eclssReq(u(), garden)[k], 0), set: (v) => { eclssReq(u(), garden)[k] = sat(fin(+v, 0) / 100); } });
    const dev = (sid, label, code, settings, obsx) => addDev(sid, { label, code, sector: c.sector, room, subsystem: 'lifesupport', host: 'ctl.lifesupport', groups: ['lss.stages'], docTerminal: 'doc.lifesupport', alive: unitAlive, settings, obs: obsx || {} });
    const zones = id === 'lss.eclss_a' ? [false, true] : [false];
    const U = id === 'lss.eclss_a' ? 'ECLSS-A' : 'ECLSS-B';
    dev(id + '.fans', U + ' ventilation fans', 'FAN_DRV', { speed_request: frac(false, 'fan') }, { actual_speed: () => 100 * fin(u().fanActual, 0), running: () => fin(u().fanActual, 0) > 0.05 });
    for (const g of zones) {
      const pre = id + (g ? '.garden_' : '.'), lab = U + (g ? ' garden riser ' : ' ');
      dev(pre + 'n2_valve', lab + 'N2 makeup valve', 'VLV_DRV', { position_request: frac(g, 'n2') }, { position: () => 100 * fin(eclssReq(u(), g).n2, 0) });
      dev(pre + 'o2_valve', lab + 'O2 makeup valve', 'VLV_DRV', { position_request: frac(g, 'o2') }, { position: () => 100 * fin(eclssReq(u(), g).o2, 0) });
      dev(pre + 'co2_bed', lab + 'CO2 sorbent beds', 'SORB_DRV', { drive_request: frac(g, 'cap') }, { capture_rate: () => 3600 * fin(u()[g ? 'capKgG' : 'capKg'], 0) });
      dev(pre + 'co2_return', lab + 'carbon-bank return valve', 'VLV_DRV', { position_request: frac(g, 'ret') }, { position: () => 100 * fin(eclssReq(u(), g).ret, 0) });
      dev(pre + 'chx', lab + 'condensing heat exchanger', 'CHX_DRV', { airflow_request: frac(g, 'chx') }, { condensate_rate: () => 3600 * fin(u()[g ? 'chxKgG' : 'chxKg'], 0), coil_temperature: () => (u().processing ? CHX_COIL_C : fin(u().T, 22)) });
    }
    dev(id + '.humidifier', U + ' humidifier supply valve', 'VLV_DRV', { position_request: frac(false, 'hum') }, { position: () => 100 * fin(eclssReq(u()).hum, 0) });
  }
  // Note: a fire-zone installation group id, or the registered empty group when the compartment has none (no mist system, no gates).
  function fireGroup(g) {
    if (ops.equip.group(g).length) return g;
    if (!ops.entity.has('fire.none')) ops.entity.add('fire.none', 'group', ['GROUP'], { id: 'fire.none' });
    return 'fire.none';
  }
  // Note: installation groups of a boundary part for the installed boundary programs.
  function bndGroups(b) {
    const g = [];
    if (b.lk) g.push(b.kind === 'hatch' ? 'bnd.airlock_hatches' : 'bnd.airlock_valves');
    else if (b.kind === 'door') g.push('bnd.presence_doors');
    else if (b.lock || b.vac) g.push('bnd.auto_closed');
    else g.push('bnd.auto_open');
    if (!b.lock && !b.lk) g.push('bnd.leak_closable');
    g.push('bnd.cards');
    return g;
  }

  // ---- C12-PLANT-A: installed program sources (the station software of these subsystems)
  // Note: '#' at a line start is replaced by its step number (010, 020, …) in order; indentation is layout only.
  function PA(lines) { let n = 0; return lines.map((l) => (/^\s*#\s/.test(l) ? l.replace('#', String((n += 10)).padStart(3, '0')) : l)).join('\n'); }
  const BOUNDARY_CONTROL = PA([
    'CONTROLLER boundary_control',
    '',
    'RATE 60 s',
    '',
    '-- Pressure-boundary controller of the sector cards: doors, membranes, dampers, hatches, valves.',
    '-- mode open or closed holds a part. In auto a door follows its presence sensor, a membrane or damper',
    '-- stays open, a pressure-step lock or hull vent valve stays closed, and hold (leak response,',
    '-- ventilation stop) keeps an auto part closed. The software interlock withholds an opening above',
    '-- dp_limit or while a conflicting airlock part is open; a refused manual open is dropped (the part',
    '-- returns to auto). Airlock parts in auto belong to their airlock sequencer. Presence edges, card',
    '-- register changes and ΔP-switch clears start boundary_part for that part at once; this slow scan',
    '-- catches the rest (a part that was unreachable when its event came, restored sensor readings).',
    '',
    'SETTINGS',
    '  doors   : GROUP = bnd.presence_doors',
    '  parts   : GROUP = bnd.auto_open',
    '  shut    : GROUP = bnd.auto_closed',
    '  hatches : GROUP = bnd.airlock_hatches',
    '  valves  : GROUP = bnd.airlock_valves',
    '',
    'STEPS',
    '  #  EACH d IN doors',
    '  #    READ d.position INTO pos',
    '  #    IF pos.quality = good',
    '  #      READ d.mode INTO mode',
    '  #      LET want = 0 %',
    '  #      IF mode = "open"',
    '  #        LET want = 100 %',
    '         ENDIF',
    '  #      IF mode = "auto"',
    '  #        IF NOT d.hold AND d.presence',
    '  #          LET want = 100 %',
    '           ENDIF',
    '         ENDIF',
    '  #      LET held = FALSE',
    '  #      IF want > pos AND d.interlock_enabled AND NOT d.override',
    '  #        IF d.dp_abs > d.dp_limit',
    '  #          LET want = pos',
    '  #          LET held = TRUE',
    '  #          IF mode = "open"',
    '  #            SET d.mode VALUE "auto"',
    '             ENDIF',
    '           ENDIF',
    '         ENDIF',
    '  #      SET d.interlock_held VALUE held',
    '  #      SET d.motor_request VALUE want',
    '       ENDIF',
    '     ENDEACH',
    '',
    '  #  EACH p IN parts',
    '  #    READ p.position INTO pos',
    '  #    IF pos.quality = good',
    '  #      READ p.mode INTO mode',
    '  #      LET want = 0 %',
    '  #      IF mode = "open" OR (mode = "auto" AND NOT p.hold)',
    '  #        LET want = 100 %',
    '         ENDIF',
    '  #      LET held = FALSE',
    '  #      IF want > pos AND p.interlock_enabled AND NOT p.override',
    '  #        IF p.dp_abs > p.dp_limit',
    '  #          LET want = pos',
    '  #          LET held = TRUE',
    '  #          IF mode = "open"',
    '  #            SET p.mode VALUE "auto"',
    '             ENDIF',
    '           ENDIF',
    '         ENDIF',
    '  #      SET p.interlock_held VALUE held',
    '  #      SET p.motor_request VALUE want',
    '       ENDIF',
    '     ENDEACH',
    '',
    '  #  EACH s IN shut',
    '  #    READ s.position INTO pos',
    '  #    IF pos.quality = good',
    '  #      READ s.mode INTO mode',
    '  #      LET want = 0 %',
    '  #      IF mode = "open"',
    '  #        LET want = 100 %',
    '         ENDIF',
    '  #      LET held = FALSE',
    '  #      IF want > pos AND s.interlock_enabled AND NOT s.override',
    '  #        IF s.dp_abs > s.dp_limit',
    '  #          LET want = pos',
    '  #          LET held = TRUE',
    '  #          SET s.mode VALUE "auto"',
    '           ENDIF',
    '         ENDIF',
    '  #      SET s.interlock_held VALUE held',
    '  #      SET s.motor_request VALUE want',
    '       ENDIF',
    '     ENDEACH',
    '',
    '  #  EACH h IN hatches',
    '  #    READ h.mode INTO mode',
    '  #    IF mode.quality = good AND NOT (mode = "auto")',
    '  #      READ h.position INTO pos',
    '  #      LET want = 0 %',
    '  #      IF mode = "open"',
    '  #        LET want = 100 %',
    '         ENDIF',
    '  #      LET held = FALSE',
    '  #      IF want > pos AND h.interlock_enabled AND NOT h.override',
    '  #        IF h.dp_abs > h.dp_limit OR h.conflict_open',
    '  #          LET want = pos',
    '  #          LET held = TRUE',
    '  #          SET h.mode VALUE "auto"',
    '           ENDIF',
    '         ENDIF',
    '  #      SET h.interlock_held VALUE held',
    '  #      SET h.motor_request VALUE want',
    '       ENDIF',
    '     ENDEACH',
    '',
    '  #  EACH v IN valves',
    '  #    READ v.mode INTO mode',
    '  #    IF mode.quality = good AND NOT (mode = "auto")',
    '  #      READ v.position INTO pos',
    '  #      LET want = 0 %',
    '  #      IF mode = "open"',
    '  #        LET want = 100 %',
    '         ENDIF',
    '  #      LET held = FALSE',
    '  #      IF want > pos AND v.interlock_enabled AND NOT v.override',
    '  #        IF v.conflict_open',
    '  #          LET want = pos',
    '  #          LET held = TRUE',
    '  #          SET v.mode VALUE "auto"',
    '           ENDIF',
    '         ENDIF',
    '  #      SET v.interlock_held VALUE held',
    '  #      SET v.motor_request VALUE want',
    '       ENDIF',
    '     ENDEACH',
    'END',
  ]);
  // Note: event path of the boundary cards: one part at once on its presence edge or a register change (same rules as boundary_control).
  const BOUNDARY_PART = PA([
    'ON GROUP bnd.cards CHANGED RUN boundary_part',
    '     part = event.source',
    '     drive = event.source',
    '     REPEAT QUEUE',
    '',
    'ON GROUP bnd.presence_doors PRESENCE RUN boundary_part',
    '     part = event.source',
    '     drive = event.source',
    '     REPEAT QUEUE',
    '',
    'ON GROUP bnd.cards DP_OK RUN boundary_part',
    '     part = event.source',
    '     drive = event.source',
    '     REPEAT QUEUE',
    '',
    'PROCEDURE boundary_part',
    '',
    '-- One boundary part at once, when its card registers change (mode, hold, override, interlock), its',
    '-- presence sensor changes or its ΔP switch clears a withheld opening; boundary_control applies the',
    '-- same rules to every part every 60 s.',
    '-- auto_policy is the card configuration of auto mode; airlock parts in auto belong to their sequencer.',
    '',
    'SETTINGS',
    '  part  : BND_CTL = bnd.gate_a1_door_1',
    '  drive : BND_DRV = bnd.gate_a1_door_1',
    '',
    'STEPS',
    '  #  READ part.mode INTO mode',
    '  #  READ part.auto_policy INTO policy',
    '  #  IF NOT (mode = "auto" AND policy = "sequencer")',
    '  #    READ part.position INTO pos',
    '  #    LET want = 0 %',
    '  #    IF mode = "open"',
    '  #      LET want = 100 %',
    '       ENDIF',
    '  #    IF mode = "auto" AND NOT part.hold',
    '  #      IF policy = "open" OR (policy = "presence" AND part.presence)',
    '  #        LET want = 100 %',
    '         ENDIF',
    '       ENDIF',
    '  #    LET held = FALSE',
    '  #    IF want > pos AND part.interlock_enabled AND NOT part.override',
    '  #      IF (part.dp_interlock AND part.dp_abs > part.dp_limit) OR part.conflict_open',
    '  #        LET want = pos',
    '  #        LET held = TRUE',
    '  #        IF mode = "open"',
    '  #          SET part.mode VALUE "auto"',
    '           ENDIF',
    '         ENDIF',
    '       ENDIF',
    '  #    SET part.interlock_held VALUE held',
    '  #    SET drive.motor_request VALUE want',
    '     ENDIF',
    'END',
  ]);
  const LEAK_RESPONSE = PA([
    'CONTROLLER leak_response',
    '',
    'RATE 5 s',
    '',
    '-- Rapid-decay response: a compartment falling faster than leak_rate latches its leak alarm',
    '-- (E-ATM-0305); while any compartment falls that fast, every auto door, membrane or damper beside',
    '-- a falling compartment is held closed.',
    '',
    'SETTINGS',
    '  volumes   : GROUP<ATM_MON> = atm.leak_monitored',
    '  doors     : GROUP          = bnd.presence_doors',
    '  parts     : GROUP          = bnd.auto_open',
    '  leak_rate : NUM            = -0.3',
    '',
    'STEPS',
    '  #  LET falling = FALSE',
    '  #  EACH v IN volumes',
    '  #    READ v.pressure_rate INTO rate',
    '  #    IF rate.quality = good',
    '  #      IF rate < leak_rate',
    '  #        LET falling = TRUE',
    '  #        IF NOT v.leak_alarm',
    '  #          SET v.leak_alarm VALUE TRUE',
    '           ENDIF',
    '         ENDIF',
    '       ENDIF',
    '     ENDEACH',
    '  #  IF falling',
    '  #    EACH d IN doors',
    '  #      READ d.side_leak_rate INTO side',
    '  #      IF side.quality = good',
    '  #        IF side < leak_rate',
    '  #          IF d.mode = "auto" AND NOT d.hold',
    '  #            SET d.hold VALUE TRUE',
    '  #            SET d.motor_request VALUE 0 %',
    '             ENDIF',
    '           ENDIF',
    '         ENDIF',
    '       ENDEACH',
    '',
    '  #    EACH p IN parts',
    '  #      READ p.side_leak_rate INTO side',
    '  #      IF side.quality = good',
    '  #        IF side < leak_rate',
    '  #          IF p.mode = "auto" AND NOT p.hold',
    '  #            SET p.hold VALUE TRUE',
    '  #            SET p.motor_request VALUE 0 %',
    '             ENDIF',
    '           ENDIF',
    '         ENDIF',
    '       ENDEACH',
    '     ENDIF',
    'END',
  ]);
  // Note: airlock sequencer of one lock (FIX-F2 parts); the pump-down limit follows the lock volume and pump speed.
  // Note: operands of one lock for the airlock_cycle procedure (its parts, volume and step limits from the lock volume, pump and hatch travel).
  function lockOperands(k) {
    const L = LOCKS[k], a = L.agg;
    return {
      lock: a, seq: a, volume: L.cid, inner: a + '_inner', outer: a + '_outer', vent: a + '_vent', equal: a + '_equal',
      inner_drive: a + '_inner', outer_drive: a + '_outer', vent_drive: a + '_vent', equal_drive: a + '_equal', pump: a + '_pump',
      travel: Math.round(L.travel * 3 + 10), pump_limit: Math.round(3 * (COMPS[CIDX[L.cid]].V / L.Sv) * Math.log(88 / 10) + 60),
    };
  }
  // Note: operand lines of a binding that starts airlock_cycle for lock k.
  const lockOperandLines = (k) => Object.entries(lockOperands(k)).map(([n, v]) => '     ' + n + ' = ' + (typeof v === 'number' ? v + ' s' : v));
  // Note: one airlock sequencer procedure for every lock (Q18); the lock's parts and limits are operands (defaults: the first lock).
  function airlockSource() {
    const k = LOCK_KEYS[0], L = LOCKS[k], a = L.agg, D = lockOperands(k);
    const pumpLimit = D.pump_limit, travel = D.travel;
    return PA([
      'PROCEDURE airlock_cycle',
      '',
      '-- Airlock pressure cycle of one lock: to = vented depressurises, to = pressurised repressurises,',
      '-- to = toggle picks the other state. passage opens the outer hatch after venting, or opens the inner',
      '-- hatch for dwell after repressurising. Every step waits with its own limit on the lock card clock; a',
      '-- failed step reports, and the sequence closes both valves and stops the pump (hatches stay where',
      '-- they are). The lock (parts, volume, pump, limits) comes from the binding or the docking request.',
      '',
      'SETTINGS',
      '  lock        : BND_CTL  = ' + a,
      '  seq         : LCK_SEQ  = ' + a,
      '  volume      : ATM_MON  = ' + L.cid,
      '  inner       : BND_CTL  = ' + a + '_inner',
      '  outer       : BND_CTL  = ' + a + '_outer',
      '  vent        : BND_CTL  = ' + a + '_vent',
      '  equal       : BND_CTL  = ' + a + '_equal',
      '  inner_drive : BND_DRV  = ' + a + '_inner',
      '  outer_drive : BND_DRV  = ' + a + '_outer',
      '  vent_drive  : BND_DRV  = ' + a + '_vent',
      '  equal_drive : BND_DRV  = ' + a + '_equal',
      '  pump        : PUMP_DRV = ' + a + '_pump',
      '  to          : TEXT     = "toggle"',
      '  passage     : BOOL     = FALSE',
      '  pump_down   : PRESSURE = 10 kPa',
      '  vacuum      : PRESSURE = 0.3 kPa',
      '  equalised   : PRESSURE = 0.5 kPa',
      '  settled     : PRESSURE = 1 kPa',
      '  hold_rise   : PRESSURE = 1 kPa',
      '  travel      : DURATION = ' + travel + ' s',
      '  pump_limit  : DURATION = ' + pumpLimit + ' s',
      '  vent_limit  : DURATION = 180 s',
      '  equal_limit : DURATION = 300 s',
      '  settle_min  : DURATION = 60 s',
      '  settle_max  : DURATION = 600 s',
      '  dwell       : DURATION = 5 s',
      '',
      'STEPS',
      '  #  LET dir = to',
      '  #  IF to = "toggle"',
      '  #    IF seq.lock_state = "vented"',
      '  #      LET dir = "pressurised"',
      '       ELSE',
      '  #      LET dir = "vented"',
      '       ENDIF',
      '     ENDIF',
      '  #  SET inner.mode VALUE "auto"',
      '  #  SET outer.mode VALUE "auto"',
      '  #  SET vent.mode VALUE "auto"',
      '  #  SET equal.mode VALUE "auto"',
      '  #  SET seq.cycle_ok VALUE FALSE',
      '  #  LET ok = TRUE',
      '',
      '  #  IF dir = "vented"',
      '  #    SET equal_drive.motor_request VALUE 0 %',
      '  #    SET vent_drive.motor_request VALUE 0 %',
      '  #    SET outer_drive.motor_request VALUE 0 %',
      '  #    READ seq.card_time INTO t0',
      '  #    WAIT UNTIL (equal.position < 1 % AND vent.position < 1 % AND outer.position < 1 %) OR seq.card_time - t0 > travel',
      '  #    IF equal.position > 1 % OR vent.position > 1 % OR outer.position > 1 %',
      '  #      REPORT E-BND-0405',
      '           device = lock',
      '           detail = "valves or outer hatch did not close"',
      '  #      LET ok = FALSE',
      '       ENDIF',
      '  #    IF ok AND passage AND seq.lock_state = "pressurised"',
      '  #      IF inner.interlock_enabled AND (inner.conflict_open OR inner.dp_abs > inner.dp_limit)',
      '  #        REPORT E-BND-0402',
      '             device = inner',
      '             detail = "entry: inner hatch held by its interlock"',
      '  #        LET ok = FALSE',
      '         ELSE',
      '  #        SET inner_drive.motor_request VALUE 100 %',
      '  #        READ seq.card_time INTO t0',
      '  #        WAIT UNTIL inner.position > 99 % OR seq.card_time - t0 > travel',
      '  #        WAIT dwell',
      '         ENDIF',
      '       ENDIF',
      '  #    SET inner_drive.motor_request VALUE 0 %',
      '  #    READ seq.card_time INTO t0',
      '  #    WAIT UNTIL inner.position < 1 % OR seq.card_time - t0 > travel',
      '  #    IF ok AND NOT inner.sealed',
      '  #      REPORT E-BND-0404',
      '           device = inner',
      '           detail = "inner hatch closed, seal not holding"',
      '  #      LET ok = FALSE',
      '       ENDIF',
      '  #    IF ok',
      '  #      SET pump.drive_request VALUE 100 %',
      '  #      READ seq.card_time INTO t0',
      '  #      WAIT UNTIL volume.pressure <= pump_down OR seq.card_time - t0 > pump_limit',
      '  #      SET pump.drive_request VALUE 0 %',
      '  #      IF volume.pressure > pump_down',
      '  #        REPORT E-BND-0401',
      '             device = pump',
      '             detail = "pump-down incomplete (pump stopped or unpowered, or inner hatch or equalisation valve leaking)"',
      '  #        LET ok = FALSE',
      '         ENDIF',
      '       ENDIF',
      '  #    IF ok',
      '  #      SET vent_drive.motor_request VALUE 100 %',
      '  #      READ seq.card_time INTO t0',
      '  #      WAIT UNTIL volume.pressure <= vacuum OR seq.card_time - t0 > vent_limit',
      '  #      SET vent_drive.motor_request VALUE 0 %',
      '  #      IF volume.pressure > vacuum',
      '  #        REPORT E-BND-0401',
      '             device = vent',
      '             detail = "lock not at vacuum with the vent valve open"',
      '  #        LET ok = FALSE',
      '         ENDIF',
      '       ENDIF',
      '  #    IF ok',
      '  #      READ seq.card_time INTO t0',
      '  #      WAIT UNTIL vent.position < 1 % OR seq.card_time - t0 > travel',
      '  #      READ volume.pressure INTO p0',
      '  #      WAIT 10 s',
      '  #      IF volume.pressure - p0 > hold_rise',
      '  #        REPORT E-BND-0404',
      '             device = inner',
      '             detail = "vacuum hold: lock pressure rose (inner hatch or equalisation valve leaking)"',
      '  #        LET ok = FALSE',
      '         ENDIF',
      '       ENDIF',
      '  #    IF ok AND passage',
      '  #      IF outer.interlock_enabled AND (outer.conflict_open OR outer.dp_abs > outer.dp_limit)',
      '  #        REPORT E-BND-0402',
      '             device = outer',
      '             detail = "outer hatch held by its interlock"',
      '  #        LET ok = FALSE',
      '         ELSE',
      '  #        SET outer_drive.motor_request VALUE 100 %',
      '  #        READ seq.card_time INTO t0',
      '  #        WAIT UNTIL outer.position > 99 % OR seq.card_time - t0 > travel',
      '  #        IF outer.position < 99 %',
      '  #          REPORT E-BND-0401',
      '               device = outer',
      '               detail = "outer hatch did not open"',
      '  #          LET ok = FALSE',
      '           ENDIF',
      '         ENDIF',
      '       ENDIF',
      '     ELSE',
      '  #    SET vent_drive.motor_request VALUE 0 %',
      '  #    SET outer_drive.motor_request VALUE 0 %',
      '  #    SET inner_drive.motor_request VALUE 0 %',
      '  #    READ seq.card_time INTO t0',
      '  #    WAIT UNTIL (vent.position < 1 % AND outer.position < 1 % AND inner.position < 1 %) OR seq.card_time - t0 > travel',
      '  #    IF vent.position > 1 % OR outer.position > 1 % OR inner.position > 1 %',
      '  #      REPORT E-BND-0405',
      '           device = lock',
      '           detail = "hatches or vent valve did not close"',
      '  #      LET ok = FALSE',
      '       ENDIF',
      '  #    IF ok',
      '  #      IF equal.interlock_enabled AND equal.conflict_open',
      '  #        REPORT E-BND-0402',
      '             device = equal',
      '             detail = "equalisation valve held by its interlock"',
      '  #        LET ok = FALSE',
      '         ELSE',
      '  #        SET equal_drive.motor_request VALUE 100 %',
      '  #        READ seq.card_time INTO t0',
      '  #        WAIT UNTIL abs(lock.dp) <= equalised OR seq.card_time - t0 > equal_limit',
      '  #        IF abs(lock.dp) > equalised',
      '  #          REPORT E-BND-0404',
      '               device = outer',
      '               detail = "not equalised (outer hatch or vent valve leaking, or the cabin side too low)"',
      '  #          LET ok = FALSE',
      '           ENDIF',
      '         ENDIF',
      '       ENDIF',
      '  #    IF ok',
      '  #      READ seq.card_time INTO t0',
      '  #      WAIT UNTIL (seq.card_time - t0 >= settle_min AND abs(seq.gas_dt) < 3) OR seq.card_time - t0 > settle_max',
      '  #      IF abs(lock.dp) > settled',
      '  #        REPORT E-BND-0404',
      '             device = outer',
      '             detail = "settling hold: lock below the cabin (outer hatch or vent valve leaking)"',
      '  #        LET ok = FALSE',
      '         ENDIF',
      '       ENDIF',
      '  #    IF ok AND passage',
      '  #      SET inner_drive.motor_request VALUE 100 %',
      '  #      READ seq.card_time INTO t0',
      '  #      WAIT UNTIL inner.position > 99 % OR seq.card_time - t0 > travel',
      '  #      WAIT dwell',
      '  #      SET inner_drive.motor_request VALUE 0 %',
      '  #      READ seq.card_time INTO t0',
      '  #      WAIT UNTIL inner.position < 1 % OR seq.card_time - t0 > travel',
      '       ENDIF',
      '     ENDIF',
      '',
      '  #  SET equal_drive.motor_request VALUE 0 %',
      '  #  SET pump.drive_request VALUE 0 %',
      '  #  IF NOT ok',
      '  #    SET vent_drive.motor_request VALUE 0 %',
      '     ENDIF',
      '  #  SET seq.cycle_ok VALUE ok',
      'END',
    ]);
  }
  // Note: the physical cycle buttons of the airlock panels (C12-CONTROLS places them); a press toggles the lock state without passage.
  function airlockButtonsSource(keys) {
    const L = ['-- Airlock panel CYCLE buttons: each press starts that lock sequencer (toggle, no passage); a press while it runs is refused (busy).', ''];
    for (const k of keys) L.push('ON ' + LOCKS[k].agg + '.cycle_button PRESSED RUN airlock_cycle', ...lockOperandLines(k), '     to = "toggle"', '     passage = FALSE', '     REPEAT BUSY', '');
    return L.join('\n');
  }
  // Note: ECLSS regulation (both units, ring and garden riser) at 1 s; the setpoints and stage enables are the unit registers (ATM_CTL settings), the laws and bands are here.
  const ECLSS_REGULATION = (() => {
    const zone = (u, pre, garden) => {
      const P = garden ? 'garden_pressure' : u + '.pressure_setpoint', O2 = garden ? 'garden_ppo2' : '(' + u + '.o2_setpoint / 100 %) * ' + u + '.pressure_setpoint';
      const dry = u + (garden ? '.garden_dry_pressure_ref' : '.dry_pressure_ref'), po2 = u + (garden ? '.garden_ppo2_ref' : '.ppo2_ref');
      const co2 = u + (garden ? '.garden_co2' : '.co2'), rh = u + (garden ? '.garden_humidity' : '.humidity');
      const vap = garden ? 'garden_vapour' : 'ring_vapour', rhHi = garden ? 'garden_rh_high' : 'ring_rh_high';
      const L = [
        '  #  IF ' + u + '.n2_makeup',
        '  #    SET ' + pre + 'n2.position_request VALUE 100 % * clamp((' + P + ' - ' + vap + ' - makeup_margin - ' + dry + ') / makeup_band, 0, 1)',
        '     ELSE',
        '  #    SET ' + pre + 'n2.position_request VALUE 0 %',
        '     ENDIF',
        '  #  IF ' + u + '.o2_makeup',
        '  #    SET ' + pre + 'o2.position_request VALUE 100 % * clamp((' + O2 + ' - makeup_margin - ' + po2 + ') / makeup_band, 0, 1)',
        '     ELSE',
        '  #    SET ' + pre + 'o2.position_request VALUE 0 %',
        '     ENDIF',
        '  #  IF ' + u + '.co2_removal',
        '  #    SET ' + pre + 'bed.drive_request VALUE 100 % * clamp((' + co2 + ' - capture_above) / capture_band, 0, 1)',
        '  #    SET ' + pre + 'return.position_request VALUE 100 % * clamp((return_below - ' + co2 + ') / return_band, 0, 1)',
        '     ELSE',
        '  #    SET ' + pre + 'bed.drive_request VALUE 0 %',
        '  #    SET ' + pre + 'return.position_request VALUE 0 %',
        '     ENDIF',
        '  #  IF ' + u + '.humidity_control',
        '  #    SET ' + pre + 'chx.airflow_request VALUE 100 % * clamp((' + rh + ' - ' + rhHi + ') / rh_band, 0, 1)',
      ];
      if (!garden) L.push('  #    SET ' + pre + 'hum.position_request VALUE 100 % * clamp((ring_rh_low - ' + rh + ') / humidifier_band, 0, 1)');
      L.push('     ELSE', '  #    SET ' + pre + 'chx.airflow_request VALUE 0 %');
      if (!garden) L.push('  #    SET ' + pre + 'hum.position_request VALUE 0 %');
      L.push('     ENDIF', '');
      return L;
    };
    const dev = (u, id) => [
      '  ' + u + '_fans   : FAN_DRV  = ' + id + '.fans',
      '  ' + u + '_n2     : VLV_DRV  = ' + id + '.n2_valve',
      '  ' + u + '_o2     : VLV_DRV  = ' + id + '.o2_valve',
      '  ' + u + '_bed    : SORB_DRV = ' + id + '.co2_bed',
      '  ' + u + '_return : VLV_DRV  = ' + id + '.co2_return',
      '  ' + u + '_chx    : CHX_DRV  = ' + id + '.chx',
      '  ' + u + '_hum    : VLV_DRV  = ' + id + '.humidifier',
    ];
    return PA([
      'CONTROLLER eclss_regulation',
      '',
      'RATE 5 s',
      '',
      '-- Air revitalization of ECLSS-A (ring and garden riser) and ECLSS-B (Home Core backup).',
      '-- unit_mode on or auto runs a unit; ECLSS-B in auto takes over while ECLSS-A is not processing.',
      '-- Makeup keys on the gas inventory (pressures referred to the nominal temperature); CO2 is',
      '-- captured into the carbon bank above capture_above and returned below return_below (the plants',
      '-- need it); the condensing exchangers hold humidity below the high band, the humidifier above the low band.',
      '',
      'SETTINGS',
      '  unit_a          : ATM_CTL  = lss.eclss_a',
      '  unit_b          : ATM_CTL  = lss.eclss_b',
    ].concat(dev('a', 'lss.eclss_a'), [
      '  g_n2            : VLV_DRV  = lss.eclss_a.garden_n2_valve',
      '  g_o2            : VLV_DRV  = lss.eclss_a.garden_o2_valve',
      '  g_bed           : SORB_DRV = lss.eclss_a.garden_co2_bed',
      '  g_return        : VLV_DRV  = lss.eclss_a.garden_co2_return',
      '  g_chx           : CHX_DRV  = lss.eclss_a.garden_chx',
    ], dev('b', 'lss.eclss_b'), [
      '  ring_vapour     : PRESSURE = 1.11 kPa',
      '  garden_pressure : PRESSURE = 80 kPa',
      '  garden_ppo2     : PRESSURE = 19 kPa',
      '  garden_vapour   : PRESSURE = 1.97 kPa',
      '  makeup_margin   : PRESSURE = 0.1 kPa',
      '  makeup_band     : PRESSURE = 0.5 kPa',
      '  capture_above   : PRESSURE = 0.15 kPa',
      '  capture_band    : PRESSURE = 0.1 kPa',
      '  return_below    : PRESSURE = 0.06 kPa',
      '  return_band     : PRESSURE = 0.03 kPa',
      '  ring_rh_high    : FRACTION = 45 %',
      '  garden_rh_high  : FRACTION = 72 %',
      '  rh_band         : FRACTION = 1 %',
      '  ring_rh_low     : FRACTION = 38 %',
      '  humidifier_band : FRACTION = 2 %',
      '',
      'STEPS',
      '  #  READ unit_a.unit_mode INTO mode_a',
      '  #  READ unit_b.unit_mode INTO mode_b',
      '  #  SET unit_a.run_request VALUE mode_a = "on" OR mode_a = "auto"',
      '  #  SET unit_b.run_request VALUE mode_b = "on" OR (mode_b = "auto" AND NOT unit_a.processing)',
      '  #  SET a_fans.speed_request VALUE unit_a.fan_speed',
      '  #  SET b_fans.speed_request VALUE unit_b.fan_speed',
      '',
      '  #  IF unit_a.processing',
    ], zone('unit_a', 'a_', false), zone('unit_a', 'g_', true), [
      '     ENDIF',
      '  #  IF unit_b.processing',
    ], zone('unit_b', 'b_', false), [
      '     ENDIF',
      'END',
    ]));
  })();
  const FIRE_DETECTION = PA([
    'CONTROLLER fire_detection',
    '',
    'RATE 5 s',
    '',
    '-- Fire detection panel: a detector head above its smoke, CO or NH3 limit at two scans in a row',
    '-- latches its alarm (E-FIR-1001 / E-TOX-1102) and stops the ventilation of that compartment; a',
    '-- second criterion (flame, heat, CO, manual alarm) confirms it (E-FIR-1002), discharges the',
    '-- zone water mist in auto and, when enabled, closes the bounding gates. An alarm clears after',
    '-- clear_time of quiet readings unless a manual alarm holds it. An automatic mist discharge',
    '-- stops after its soak time without flame and with the gas below soak_gas.',
    '',
    'SETTINGS',
    '  panel        : FIR_CTL         = fire.panel',
    '  detectors    : GROUP<FIR_DET>  = fire.detectors',
    '  mists        : GROUP<FIR_MIST> = fire.mist',
    '  scan         : DURATION        = 5 s',
    '  clear_time   : DURATION        = 60 s',
    '  confirm_heat : TEMPERATURE     = 57 degC',
    '  confirm_co   : NUM             = 150',
    '  soak_gas     : TEMPERATURE     = 40 degC',
    '',
    'STEPS',
    '  #  READ panel.smoke_limit INTO smoke_limit',
    '  #  READ panel.co_limit INTO co_limit',
    '  #  READ panel.nh3_limit INTO nh3_limit',
    '  #  EACH det IN detectors',
    '  #    READ det.smoke INTO smoke',
    '  #    IF smoke.quality = good',
    '  #      READ det.co INTO co',
    '  #      READ det.nh3 INTO nh3',
    '  #      LET over = smoke > smoke_limit OR co > co_limit OR nh3 > nh3_limit',
    '  #      IF NOT det.alarm',
    '  #        IF over AND det.pre_alarm',
    '  #          LET kind = "nh3"',
    '  #          IF co > co_limit',
    '  #            LET kind = "co"',
    '             ENDIF',
    '  #          IF smoke > smoke_limit',
    '  #            LET kind = "smoke"',
    '             ENDIF',
    '  #          SET det.alarm_kind VALUE kind',
    '  #          SET det.alarm VALUE TRUE',
    '           ELSE',
    '  #          SET det.pre_alarm VALUE over',
    '           ENDIF',
    '         ENDIF',
    '  #      LET fresh = FALSE',
    '  #      IF det.alarm AND NOT det.confirmed AND NOT (det.alarm_kind = "nh3")',
    '  #        IF det.flame OR det.temperature > confirm_heat OR co > confirm_co OR det.manual OR panel.confirm = "smoke_only"',
    '  #          SET det.confirmed VALUE TRUE',
    '  #          LET fresh = TRUE',
    '           ENDIF',
    '         ENDIF',
    '  #      IF fresh AND panel.mist_auto',
    '  #        EACH m IN det.mist',
    '  #          IF m.mode = "auto" AND NOT m.auto_started',
    '  #            m.discharge',
    '  #            SET m.auto_started VALUE TRUE',
    '  #            SET m.quiet_time VALUE 0 s',
    '             ENDIF',
    '           ENDEACH',
    '         ENDIF',
    '  #      IF fresh AND panel.auto_close_gates',
    '  #        EACH g IN det.gates',
    '  #          SET g.mode VALUE "closed"',
    '           ENDEACH',
    '         ENDIF',
    '  #      IF det.alarm',
    '  #        IF smoke < smoke_limit * 0.5 AND co < co_limit * 0.5 AND nh3 < nh3_limit * 0.5',
    '  #          SET det.quiet_time VALUE det.quiet_time + scan',
    '           ELSE',
    '  #          SET det.quiet_time VALUE 0 s',
    '           ENDIF',
    '  #        IF det.quiet_time >= clear_time AND NOT det.manual',
    '  #          SET det.alarm VALUE FALSE',
    '           ENDIF',
    '         ENDIF',
    '       ENDIF',
    '     ENDEACH',
    '',
    '-- Zone response: ventilation stop of every alarmed zone not yet answered. vent_stopped drives the',
    '-- panel relay that releases the zone fire dampers (hardwired); the boundary cards of the openings in',
    '-- auto are also told to hold closed. A card that does not answer (no path, no supply) leaves the',
    '-- response pending, so the next scan tries again.',
    '  #  IF panel.alarms > 0',
    '  #    EACH det IN detectors',
    '  #      IF det.alarm AND NOT det.responded',
    '  #        LET done = TRUE',
    '  #        IF panel.vent_stop',
    '  #          SET det.vent_stopped VALUE TRUE',
    '  #          EACH v IN det.ventilation',
    '  #            READ v.mode INTO vm',
    '  #            IF vm.quality = good',
    '  #              SET v.hold VALUE v.hold OR vm = "auto"',
    '               ELSE',
    '  #              LET done = FALSE',
    '               ENDIF',
    '             ENDEACH',
    '           ENDIF',
    '  #        IF done',
    '  #          SET det.responded VALUE TRUE',
    '           ENDIF',
    '         ENDIF',
    '       ENDEACH',
    '     ENDIF',
    '',
    '  #  EACH m IN mists',
    '  #    IF m.auto_started',
    '  #      IF m.flame OR m.gas_temperature > soak_gas',
    '  #        SET m.quiet_time VALUE 0 s',
    '         ELSE',
    '  #        SET m.quiet_time VALUE m.quiet_time + scan',
    '         ENDIF',
    '  #      IF m.mode = "auto" AND m.quiet_time >= m.soak_time',
    '  #        m.stop',
    '  #        SET m.auto_started VALUE FALSE',
    '         ENDIF',
    '       ENDIF',
    '     ENDEACH',
    'END',
  ]);
  // Note: manual alarm, reset and isolation procedures of one compartment (entry points of FIR_CTL trigger, reset_zone, isolate_zone and of the panel controls).
  const FIRE_MANUAL = PA([
    'PROCEDURE fire_manual_alarm',
    '',
    '-- Manual fire alarm of one compartment: latches the manual alarm; the next detection scan runs the',
    '-- zone response and confirms it.',
    '',
    'SETTINGS',
    '  det : FIR_DET = fire.det.room_mh1',
    '',
    'STEPS',
    '  #  SET det.manual VALUE TRUE',
    '  #  IF NOT det.alarm',
    '  #    SET det.alarm_kind VALUE "manual"',
    '  #    SET det.alarm VALUE TRUE',
    '     ENDIF',
    'END',
  ]);
  const FIRE_RESET = PA([
    'PROCEDURE fire_zone_reset',
    '',
    '-- Release the ventilation stop of one compartment: its dampers (and a zone door) return to auto.',
    '-- Opening a smoky zone moves its smoke into the parent volume.',
    '',
    'SETTINGS',
    '  det : FIR_DET = fire.det.room_mh1',
    '',
    'STEPS',
    '  #  SET det.manual VALUE FALSE',
    '  #  SET det.vent_stopped VALUE FALSE',
    '  #  EACH p IN det.release',
    '  #    SET p.hold VALUE FALSE',
    '  #    IF p.mode = "closed"',
    '  #      SET p.mode VALUE "auto"',
    '       ENDIF',
    '     ENDEACH',
    'END',
  ]);
  const FIRE_PANEL_RESET = PA([
    'ON fire.panel.reset_button PRESSED RUN fire_panel_reset',
    '     REPEAT IGNORE',
    '',
    'PROCEDURE fire_panel_reset',
    '',
    '-- Panel RESET button: releases the manual latch and the ventilation stop of every compartment in',
    '-- alarm or with its ventilation stopped.',
    '',
    'SETTINGS',
    '  detectors : GROUP<FIR_DET> = fire.detectors',
    '',
    'STEPS',
    '  #  EACH det IN detectors',
    '  #    IF det.alarm OR det.vent_stopped OR det.manual',
    '  #      SET det.manual VALUE FALSE',
    '  #      SET det.vent_stopped VALUE FALSE',
    '  #      EACH p IN det.release',
    '  #        SET p.hold VALUE FALSE',
    '  #        IF p.mode = "closed"',
    '  #          SET p.mode VALUE "auto"',
    '           ENDIF',
    '         ENDEACH',
    '       ENDIF',
    '     ENDEACH',
    'END',
  ]);
  const FIRE_ISOLATE = PA([
    'PROCEDURE fire_zone_isolate',
    '',
    '-- Close every boundary of one compartment (zone door and damper; ring volumes both gates as smoke',
    '-- barriers) and wait until they report sealed.',
    '',
    'SETTINGS',
    '  det        : FIR_DET  = fire.det.room_mh1',
    '  seal_limit : DURATION = 400 s',
    '',
    'STEPS',
    '  #  EACH p IN det.isolation',
    '  #    SET p.mode VALUE "closed"',
    '     ENDEACH',
    '  #  WAIT UNTIL det.isolated',
    '       TIMEOUT seal_limit',
    'END',
  ]);
  // Note: mist release buttons of the fire panel (C12-CONTROLS): a press discharges that zone system (manual discharge; the soak-time stop does not apply).
  function mistButtonsSource() {
    const L = ['-- Fire panel MIST RELEASE buttons (guarded): a press starts a manual discharge of that zone system.', ''];
    for (const z of ZLIST) if (z.mist) L.push('ON fire.mist.' + z.key + '.release_button PRESSED RUN mist_release', '     mist = fire.mist.' + z.key, '     REPEAT IGNORE', '');
    L.push('PROCEDURE mist_release', '', 'SETTINGS', '  mist : FIR_MIST = fire.mist.mh1', '', 'STEPS', '  010  mist.discharge', '         RESULT flow', '  020  WAIT flow.done', '         TIMEOUT 30 s', 'END');
    return L.join('\n');
  }
  const VENT_ZONE = PA([
    'PROCEDURE vent_zone',
    '',
    '-- Vent one sealed fire zone to space through its hull vent valve (fire or ammonia response).',
    '-- The software interlock vent_interlock of the ECLSS unit needs door and damper sealed.',
    '',
    'SETTINGS',
    '  unit       : ATM_CTL  = lss.eclss_a',
    '  zone       : ATM_MON  = atm.room.fab',
    '  door       : BND_CTL  = bnd.room.fab_door',
    '  damper     : BND_CTL  = bnd.room.fab_vent',
    '  valve      : BND_CTL  = bnd.room.fab_hullvent',
    '  valve_drv  : BND_DRV  = bnd.room.fab_hullvent',
    '  vented     : PRESSURE = 5 kPa',
    '  vent_limit : DURATION = 1 h',
    '',
    'STEPS',
    '  #  IF unit.vent_interlock AND NOT (door.sealed AND damper.sealed)',
    '  #    REPORT E-FIR-1006',
    '         device = unit',
    '         detail = "zone door or HVAC damper not sealed"',
    '     ELSE',
    '  #    SET valve.override VALUE TRUE',
    '  #    SET valve.mode VALUE "open"',
    '  #    SET valve_drv.motor_request VALUE 100 %',
    '  #    WAIT UNTIL zone.pressure < vented',
    '         TIMEOUT vent_limit',
    '     ENDIF',
    'END',
  ]);
  const REPRESS_ZONE = PA([
    'PROCEDURE repress_zone',
    '',
    '-- Close the hull vent valve of one zone and equalise it with its parent volume through the HVAC',
    '-- damper (the damper interlock is overridden for this operation). The zone ventilation stop is',
    '-- released first, so the panel relay lets the fire damper open.',
    '',
    'SETTINGS',
    '  det         : FIR_DET  = fire.det.room_fab',
    '  valve       : BND_CTL  = bnd.room.fab_hullvent',
    '  valve_drv   : BND_DRV  = bnd.room.fab_hullvent',
    '  damper      : BND_CTL  = bnd.room.fab_vent',
    '  damper_drv  : BND_DRV  = bnd.room.fab_vent',
    '  equalised   : PRESSURE = 1 kPa',
    '  equal_limit : DURATION = 1 h',
    '',
    'STEPS',
    '  #  SET det.vent_stopped VALUE FALSE',
    '  #  SET valve.override VALUE FALSE',
    '  #  SET valve.mode VALUE "closed"',
    '  #  SET valve_drv.motor_request VALUE 0 %',
    '  #  SET damper.override VALUE TRUE',
    '  #  SET damper.hold VALUE FALSE',
    '  #  SET damper.mode VALUE "open"',
    '  #  SET damper_drv.motor_request VALUE 100 %',
    '  #  WAIT UNTIL damper.dp_abs < equalised AND damper.position > 95 %',
    '       TIMEOUT equal_limit',
    '  #  SET damper.override VALUE FALSE',
    '  #  SET damper.mode VALUE "auto"',
    'END',
  ]);
  const ISOLATE_SECTOR = PA([
    'PROCEDURE isolate_sector',
    '',
    '-- Close both gates bounding a ring sector (membranes, pedestrian leaves, ducts) and wait until sealed.',
    '-- A gate that reports blocked (jammed, stalled or unpowered) ends the wait: E-ATM-0306.',
    '',
    'SETTINGS',
    '  gate_a     : BND_CTL  = bnd.gate_d1',
    '  gate_b     : BND_CTL  = bnd.gate_d2',
    '  start_time : DURATION = 5 s',
    '  seal_limit : DURATION = 400 s',
    '',
    'STEPS',
    '  #  SET gate_a.mode VALUE "closed"',
    '  #  SET gate_b.mode VALUE "closed"',
    '  #  WAIT start_time',
    '  #  WAIT UNTIL (gate_a.sealed AND gate_b.sealed) OR gate_a.blocked OR gate_b.blocked',
    '       TIMEOUT seal_limit',
    '  #  IF NOT gate_a.sealed',
    '  #    REPORT E-ATM-0306',
    '         device = gate_a',
    '         detail = "gate not sealed after the isolation command"',
    '     ENDIF',
    '  #  IF NOT gate_b.sealed',
    '  #    REPORT E-ATM-0306',
    '         device = gate_b',
    '         detail = "gate not sealed after the isolation command"',
    '     ENDIF',
    'END',
  ]);
  const RESTORE_SECTOR = PA([
    'PROCEDURE restore_sector',
    '',
    '-- Return both gates of a ring sector to auto (membranes stowed, ducts open) and wait until open.',
    '',
    'SETTINGS',
    '  gate_a     : BND_CTL  = bnd.gate_d1',
    '  gate_b     : BND_CTL  = bnd.gate_d2',
    '  open_limit : DURATION = 400 s',
    '',
    'STEPS',
    '  #  SET gate_a.mode VALUE "auto"',
    '  #  SET gate_b.mode VALUE "auto"',
    '  #  WAIT UNTIL gate_a.position > 99 % AND gate_b.position > 99 %',
    '       TIMEOUT open_limit',
    'END',
  ]);
  // Note: sector isolation selector of the Atmosphere Control Centre (NONE, S1 … S6): the selected sector is isolated, the previous one restored.
  function sectorSelectorSource() {
    const L = ['ON lss.eclss_a.sector_isolation_selector SELECTED RUN sector_isolation_select', '     value = event.value', '     REPEAT QUEUE', '',
      'PROCEDURE sector_isolation_select', '', '-- Isolation selector: isolates the selected sector (both bounding gates) and restores the previously selected one.', '',
      'SETTINGS', '  value : TEXT = "NONE"', '', 'STATE', '  isolated : TEXT = "NONE"', '', 'STEPS'];
    const gates = (k) => ['bnd.gate_' + H.C.GATE_TAGS[2 * k], 'bnd.gate_' + H.C.GATE_TAGS[2 * k + 1]];
    for (let k = 0; k < 6; k++) { const [a, b] = gates(k); L.push('  #  IF isolated = "S' + (k + 1) + '" AND NOT (value = "S' + (k + 1) + '")', '  #    RUN restore_sector', '         gate_a = ' + a, '         gate_b = ' + b, '     ENDIF'); }
    for (let k = 0; k < 6; k++) { const [a, b] = gates(k); L.push('  #  IF value = "S' + (k + 1) + '" AND NOT (isolated = "S' + (k + 1) + '")', '  #    RUN isolate_sector', '         gate_a = ' + a, '         gate_b = ' + b, '     ENDIF'); }
    L.push('  #  LET isolated = value', 'END');
    return PA(L);
  }
  const WATER_TREATMENT = PA([
    'CONTROLLER water_treatment',
    '',
    'RATE 5 s',
    '',
    '-- Water processor (WPA): treats grey water into the potable tank while it has feed and room.',
    '-- A unit commanded but not processing for three cycles in a row with a full grey tank reports',
    '-- E-WTR-0504 (once per episode).',
    '',
    'SETTINGS',
    '  wpa      : WTR_VLV  = water.treatment',
    '  proc     : WTR_PROC = water.treatment',
    '  grey     : WTR_TANK = water.grey',
    '  potable  : WTR_TANK = water.potable',
    '  min_feed : VOLUME   = 200 L',
    '  full     : FRACTION = 98 %',
    '  backlog  : VOLUME   = 5000 L',
    '',
    'STATE',
    '  commanded : BOOL = FALSE',
    '  pending   : NUM  = 0',
    '',
    'STEPS',
    '  #  IF commanded AND grey.level > backlog AND NOT proc.processing',
    '  #    LET pending = pending + 1',
    '     ELSE',
    '  #    LET pending = 0',
    '     ENDIF',
    '  #  IF pending >= 3',
    '  #    REPORT E-WTR-0504',
    '         device = wpa',
    '         detail = "commanded but not processing"',
    '     ENDIF',
    '  #  LET commanded = wpa.enabled AND grey.level > min_feed AND potable.fill < full',
    '  #  SET proc.run_request VALUE commanded',
    'END',
  ]);
  const WATER_TRANSFER = PA([
    'PROCEDURE water_transfer',
    '',
    '-- Tank transfer through the manifold: open the source suction and target fill valves, run the',
    '-- transfer pump until the volume is delivered, the source is empty, the target is full or the',
    '-- pump stops; then stop and close the valves.',
    '',
    'SETTINGS',
    '  plant  : WTR_CTL  = water.controller',
    '  pump   : PUMP_DRV = water.pump_transfer',
    '  source : WTR_TANK = water.reserve',
    '  target : WTR_TANK = water.reservoir',
    '  volume : VOLUME   = 5000 L',
    '  empty  : VOLUME   = 1 L',
    '  full   : FRACTION = 99.9 %',
    '  start_time : DURATION = 5 s',
    '',
    'STEPS',
    '  #  READ plant.transfer_delivered INTO start',
    '  #  SET source.suction_request VALUE 100 %',
    '  #  SET target.fill_request VALUE 100 %',
    '  #  SET pump.drive_request VALUE 100 %',
    '  #  WAIT start_time',
    '  #  WAIT UNTIL plant.transfer_delivered - start >= volume OR source.level < empty OR target.fill >= full OR NOT pump.running',
    '  #  SET pump.drive_request VALUE 0 %',
    '  #  SET source.suction_request VALUE 0 %',
    '  #  SET target.fill_request VALUE 0 %',
    '  #  IF plant.transfer_delivered - start < volume',
    '  #    REPORT E-WTR-0502',
    '         device = plant',
    '         detail = "volume not delivered (source empty, target full or pump stopped)"',
    '     ENDIF',
    'END',
  ]);
  // Note: manual fire alarm call points (one per walkable fire zone) and the galley isolation button of the fire panel.
  function callPointsSource(pairs) {
    const L = ['-- Fire alarm call points (guarded, beside each zone fire station and on the fire panel): a press latches the manual alarm of that zone.', ''];
    for (const [k, d] of pairs) L.push('ON fire.panel.alarm_' + k + '_button PRESSED RUN fire_manual_alarm', '     det = fire.det.' + d, '     REPEAT IGNORE', '');
    return L.join('\n');
  }
  const ECLSS_UNIT_SELECT = PA([
    'ON lss.eclss_a.unit_selector SELECTED RUN eclss_unit_select',
    '     choice = event.value',
    '     REPEAT QUEUE',
    '',
    'PROCEDURE eclss_unit_select',
    '',
    '-- ECLSS unit selector of the Atmosphere Control Centre. A: ECLSS-A runs, ECLSS-B stands by.',
    '-- B: ECLSS-B runs (it serves the Home Core only), ECLSS-A stands by. AUTO: ECLSS-A runs and',
    '-- ECLSS-B takes over while ECLSS-A is not processing (eclss_regulation).',
    '',
    'SETTINGS',
    '  unit_a : ATM_CTL = lss.eclss_a',
    '  unit_b : ATM_CTL = lss.eclss_b',
    '  choice : TEXT    = "AUTO"',
    '',
    'STEPS',
    '  #  IF choice = "A"',
    '  #    SET unit_a.unit_mode VALUE "on"',
    '  #    SET unit_b.unit_mode VALUE "standby"',
    '     ELSE',
    '  #    IF choice = "B"',
    '  #      SET unit_a.unit_mode VALUE "standby"',
    '  #      SET unit_b.unit_mode VALUE "on"',
    '       ELSE',
    '  #      SET unit_a.unit_mode VALUE "auto"',
    '  #      SET unit_b.unit_mode VALUE "auto"',
    '       ENDIF',
    '     ENDIF',
    'END',
  ]);
  // Note: the transfer pump service selector uses the water controller's pump service procedure (water_pump_service, one procedure for every ctl.water pump).
  const TRANSFER_PUMP_SERVICE = [
    '-- Transfer pump service selector (OFF / AUTO / HAND) → the water controller pump service procedure.',
    '',
    'ON water.pump_transfer.service_switch SELECTED RUN water_pump_service',
    '     pump = water.pump_transfer',
    '     choice = event.value',
    '     REPEAT QUEUE',
  ].join('\n');
  // Note: ammonia-line protection (software; the relief valve stays mechanical): isolates a line on a latched pipeway NH3 alarm, or also on an annulus leak in annulus mode.
  function nh3ProtectionSource() {
    const L = ['CONTROLLER nh3_protection', '', 'RATE 5 s', '',
      '-- Ammonia line protection (THERM-NH3 §3): a latched NH3 alarm of the pipeway monitor, or in annulus',
      '-- mode also an annulus leak, drives the isolation valves closed. Reopening is the restore operation.', '', 'SETTINGS'];
    const K = Object.keys(NH3_LINES);
    for (const k of K) L.push('  line_' + k + ' : THM_NH3 = thermal.nh3_line_' + k, '  det_' + k + '  : FIR_DET = fire.det.pipeway_' + k);
    L.push('', 'STEPS');
    for (const k of K) {
      L.push('  #  IF NOT line_' + k + '.isolate_request',
        '  #    IF (NOT (line_' + k + '.auto_isolate = "off") AND det_' + k + '.alarm AND det_' + k + '.alarm_kind = "nh3") OR (line_' + k + '.auto_isolate = "annulus" AND line_' + k + '.leak_detect)',
        '  #      SET line_' + k + '.isolate_request VALUE TRUE',
        '  #      REPORT E-TOX-1104',
        '           device = line_' + k,
        '           detail = "automatic isolation (ammonia release or annulus leak)"',
        '       ENDIF',
        '     ENDIF');
    }
    L.push('END');
    return PA(L);
  }
  // Note: zone modules of the fire panel (C12-CONTROLS, Q15): per detector zone a RESET and a guarded ISOLATE button.
  function zoneButtonsSource(keys) {
    const L = ['-- Fire panel zone modules: RESET releases the ventilation stop of that zone, ISOLATE (guarded) closes its boundaries.', ''];
    for (const k of keys.reset) L.push('ON fire.panel.zone_' + k + '.reset_button PRESSED RUN fire_zone_reset', '     det = fire.det.' + k, '     REPEAT IGNORE', '');
    for (const k of keys.isolate) L.push('ON fire.panel.zone_' + k + '.isolate_button PRESSED RUN fire_zone_isolate', '     det = fire.det.' + k, '     REPEAT BUSY', '');
    // Note: the galley's own ISOLATE button beside its door (same procedure).
    if (keys.galley) L.push('ON habitat.galley.isolate_button PRESSED RUN fire_zone_isolate', '     det = fire.det.room_galley', '     REPEAT BUSY', '');
    return L.join('\n');
  }
  // Note: vent key switches of the hull-vented zones: ON vents the sealed zone, OFF closes the vent and repressurises it.
  function ventKeysSource(zs) {
    const L = ['-- Zone VENT key switches (fire panel): ON vents the sealed zone to space (vent_zone), OFF closes the', '-- hull vent valve and repressurises the zone from its parent volume (repress_zone).', ''];
    for (const z of zs) {
      const b = 'bnd.room.' + z.key, key = 'fire.panel.vent_' + z.key + '_key';
      // Note: the Fabrication Hall key's ON position is bound by C12-CONTENT (bind.vent_fab_key → vent_zone with the fab operands); this list adds only its OFF.
      if (z.key !== 'fab') L.push('ON ' + key + ' ON RUN vent_zone', '     zone = ' + z.cid, '     door = ' + b + '_door', '     damper = ' + b + '_vent', '     valve = ' + b + '_hullvent', '     valve_drv = ' + b + '_hullvent', '     REPEAT BUSY', '');
      L.push('ON ' + key + ' OFF RUN repress_zone', '     det = fire.det.' + zoneKey(z.cid), '     valve = ' + b + '_hullvent', '     valve_drv = ' + b + '_hullvent', '     damper = ' + b + '_vent', '     damper_drv = ' + b + '_vent', '     REPEAT QUEUE', '');
    }
    return L.join('\n');
  }
  // Note: water transfer panel: source and target selectors and a START button run water_transfer on the selected route.
  const WTR_SEL = [['RESERVE', 'water.reserve'], ['RESERVOIR', 'water.reservoir'], ['POTABLE', 'water.potable'], ['GREY', 'water.grey'], ['CONDENSATE', 'water.condensate']];
  function transferPanelSource() {
    const L = ['ON water.transfer.start_button PRESSED RUN water_transfer_start', '     REPEAT BUSY', '', 'PROCEDURE water_transfer_start', '',
      '-- Transfer panel START: runs water_transfer from the tank on the SOURCE selector to the tank on the',
      '-- TARGET selector (volume as set in water_transfer). The same tank on both selectors starts nothing.', '',
      'SETTINGS', '  plant  : WTR_CTL      = water.controller', '  source : CTL_SELECTOR = water.transfer.source_selector', '  target : CTL_SELECTOR = water.transfer.target_selector', '', 'STEPS',
      '  #  READ source.position INTO s', '  #  READ target.position INTO t',
      '  #  IF s = t', '  #    REPORT E-WTR-0502', '         device = plant', '         detail = "source and target selector name the same tank"', '     ENDIF'];
    for (const [a, ia] of WTR_SEL) for (const [b, ib] of WTR_SEL) if (a !== b) L.push('  #  IF s = "' + a + '" AND t = "' + b + '"', '  #    RUN water_transfer', '         source = ' + ia, '         target = ' + ib, '     ENDIF');
    L.push('END');
    return PA(L);
  }
  const TRANSFER_STOP = PA([
    'ON water.transfer.stop_button PRESSED RUN water_transfer_stop',
    '     REPEAT IGNORE',
    '',
    'PROCEDURE water_transfer_stop',
    '',
    '-- Transfer panel STOP: drives the transfer pump to zero; water_transfer then sees the pump stopped,',
    '-- closes the manifold valves and reports the volume not delivered.',
    '',
    'SETTINGS',
    '  pump : PUMP_DRV = water.pump_transfer',
    '',
    'STEPS',
    '  #  SET pump.drive_request VALUE 0 %',
    'END',
  ]);
  // Note: Home Core refuge services on the edges of the RAD_REF mode register (formerly native in the mode setter).
  const refugeRule = (name, mode, lines, doc) => ['RULE ' + name, '', ...doc, '', 'SETTINGS', '  refuge : RAD_REF = rad.refuge.home_core', '  portal : BND_CTL = bnd.home_core_portal', '  backup : ATM_CTL = lss.eclss_b', '  lights : LGT_CTL = lighting.core', '', 'TRIGGER', '  WHEN refuge.mode = "' + mode + '"', '  EDGE', '  REPEAT IGNORE', '', 'STEPS', ...lines, 'END'].join('\n');
  const REFUGE_SHELTER = refugeRule('refuge_shelter', 'shelter', ['  010  SET portal.mode VALUE "closed"', '  020  SET backup.unit_mode VALUE "on"', '  030  SET lights.schedule VALUE "always"', '  040  SET lights.level VALUE 100 %'],
    ['-- Refuge shelter mode: closes the shield door (Home Core portal), runs the Home Core air on the', '-- backup unit ECLSS-B and switches the refuge lighting to full output.']);
  const REFUGE_NORMAL = refugeRule('refuge_normal', 'normal', ['  010  SET portal.mode VALUE "auto"', '  020  SET backup.unit_mode VALUE "auto"'],
    ['-- Refuge normal service: the shield door returns to auto and ECLSS-B to auto (standby while ECLSS-A', '-- processes). The lighting keeps its setting.']);
  // Note: airlock depress pump service selectors (OFF / AUTO / HAND) at each lock's cycle station.
  function lockPumpServiceSource(keys) {
    const L = ['-- Airlock depress pump service selectors: OFF latches the drive stopped, AUTO follows the airlock', '-- program (remote reference), HAND runs the pump at its hand speed.', ''];
    for (const k of keys) L.push('ON ' + LOCKS[k].agg + '_pump.service_switch SELECTED RUN lock_pump_service', '     pump = ' + LOCKS[k].agg + '_pump', '     choice = event.value', '     REPEAT QUEUE', '');
    L.push('PROCEDURE lock_pump_service', '', 'SETTINGS', '  pump   : PUMP_CTL = ' + LOCKS[keys[0]].agg + '_pump', '  choice : TEXT     = "AUTO"', '  limit  : DURATION = 60 s', '', 'STEPS',
      '  #  IF choice = "OFF"', '  #    pump.stop', '         RESULT latch', '  #    WAIT latch.done', '         TIMEOUT limit', '     ELSE',
      '  #    IF choice = "HAND"', '  #      SET pump.reference VALUE local', '       ELSE', '  #      SET pump.reference VALUE remote', '       ENDIF',
      '  #    pump.start', '         RESULT release', '  #    WAIT release.done', '         TIMEOUT limit', '     ENDIF', 'END');
    return PA(L);
  }
  // Note: the installed programs of this part of the plant (id, host, subsystem); physical-control bindings sit in their own small programs so a missing control affects only its binding list.
  function aPrograms() {
    const P = [
      { id: 'plant.boundary_control', name: 'boundary_control', host: 'ctl.lifesupport', subsystem: 'boundaries', text: BOUNDARY_CONTROL },
      { id: 'plant.boundary_part', name: 'boundary_part', host: 'ctl.lifesupport', subsystem: 'boundaries', text: BOUNDARY_PART },
      { id: 'plant.leak_response', name: 'leak_response', host: 'ctl.lifesupport', subsystem: 'lifesupport', text: LEAK_RESPONSE },
      { id: 'plant.eclss_regulation', name: 'eclss_regulation', host: 'ctl.lifesupport', subsystem: 'lifesupport', text: ECLSS_REGULATION },
      { id: 'plant.fire_detection', name: 'fire_detection', host: PANEL, subsystem: 'lifesupport', text: FIRE_DETECTION },
      { id: 'plant.fire_manual_alarm', name: 'fire_manual_alarm', host: PANEL, subsystem: 'lifesupport', text: FIRE_MANUAL },
      { id: 'plant.fire_zone_reset', name: 'fire_zone_reset', host: PANEL, subsystem: 'lifesupport', text: FIRE_RESET },
      { id: 'plant.fire_zone_isolate', name: 'fire_zone_isolate', host: PANEL, subsystem: 'lifesupport', text: FIRE_ISOLATE },
      { id: 'plant.vent_zone', name: 'vent_zone', host: 'ctl.lifesupport', subsystem: 'lifesupport', text: VENT_ZONE },
      { id: 'plant.repress_zone', name: 'repress_zone', host: 'ctl.lifesupport', subsystem: 'lifesupport', text: REPRESS_ZONE },
      { id: 'plant.isolate_sector', name: 'isolate_sector', host: 'ctl.lifesupport', subsystem: 'lifesupport', text: ISOLATE_SECTOR },
      { id: 'plant.restore_sector', name: 'restore_sector', host: 'ctl.lifesupport', subsystem: 'lifesupport', text: RESTORE_SECTOR },
      { id: 'plant.water_treatment', name: 'water_treatment', host: 'ctl.water', subsystem: 'water', text: WATER_TREATMENT },
      { id: 'plant.water_transfer', name: 'water_transfer', host: 'ctl.water', subsystem: 'water', text: WATER_TRANSFER },
      { id: 'plant.nh3_protection', name: 'nh3_protection', host: 'ctl.thermal', subsystem: 'thermal', text: nh3ProtectionSource() },
      { id: 'plant.refuge_shelter', name: 'refuge_shelter', host: 'ctl.lifesupport', subsystem: 'radiation', text: REFUGE_SHELTER },
      { id: 'plant.refuge_normal', name: 'refuge_normal', host: 'ctl.lifesupport', subsystem: 'radiation', text: REFUGE_NORMAL },
    ];
    P.push({ id: 'plant.airlock_cycle', name: 'airlock_cycle', host: 'ctl.lifesupport', subsystem: 'boundaries', text: airlockSource() });
    // Note: physical-control binding lists (only for controls that are registered).
    const has = (id) => !!ops.equip.get(id);
    const lockKeys = LOCK_KEYS.filter((k) => has(LOCKS[k].agg + '.cycle_button'));
    if (lockKeys.length) P.push({ id: 'plant.airlock_buttons', name: 'airlock_buttons', host: 'ctl.lifesupport', subsystem: 'boundaries', text: airlockButtonsSource(lockKeys) });
    if (has('fire.panel.reset_button')) P.push({ id: 'plant.fire_panel_reset', name: 'fire_panel_reset', host: PANEL, subsystem: 'lifesupport', text: FIRE_PANEL_RESET });
    if (ZLIST.some((z) => z.mist && has('fire.mist.' + z.key + '.release_button'))) P.push({ id: 'plant.mist_release', name: 'mist_release', host: PANEL, subsystem: 'lifesupport', text: mistButtonsSource() });
    if (has('lss.eclss_a.sector_isolation_selector')) P.push({ id: 'plant.sector_isolation_select', name: 'sector_isolation_select', host: 'ctl.lifesupport', subsystem: 'lifesupport', text: sectorSelectorSource() });
    // Note: call point key = room zone key (detector room_<k>) or the detector suffix of a volume or pipeway zone.
    const detKeys = ops.equip.group('fire.detectors').map((d) => (typeof d === 'string' ? d : d.id).slice('fire.det.'.length));
    const cps = detKeys.map((d) => [d.startsWith('room_') ? d.slice(5) : d, d]).filter(([k]) => has('fire.panel.alarm_' + k + '_button'));
    if (cps.length) P.push({ id: 'plant.fire_call_points', name: 'fire_call_points', host: PANEL, subsystem: 'lifesupport', text: callPointsSource(cps) });
    if (has('lss.eclss_a.unit_selector')) P.push({ id: 'plant.eclss_unit_select', name: 'eclss_unit_select', host: 'ctl.lifesupport', subsystem: 'lifesupport', text: ECLSS_UNIT_SELECT });
    if (has('water.pump_transfer.service_switch')) P.push({ id: 'plant.transfer_pump_service', name: 'transfer_pump_service', host: 'ctl.water', subsystem: 'water', text: TRANSFER_PUMP_SERVICE });
    const lps = LOCK_KEYS.filter((k) => has(LOCKS[k].agg + '_pump.service_switch'));
    if (lps.length) P.push({ id: 'plant.lock_pump_service', name: 'lock_pump_service', host: 'ctl.lifesupport', subsystem: 'boundaries', text: lockPumpServiceSource(lps) });
    // Note: Q15 controls (C12-CONTROLS round 2): fire panel zone modules, zone vent keys, water transfer panel.
    const zk = { reset: detKeys.filter((k) => has('fire.panel.zone_' + k + '.reset_button')), isolate: detKeys.filter((k) => has('fire.panel.zone_' + k + '.isolate_button')), galley: has('habitat.galley.isolate_button') };
    if (zk.reset.length || zk.isolate.length || zk.galley) P.push({ id: 'plant.fire_zone_buttons', name: 'fire_zone_buttons', host: PANEL, subsystem: 'lifesupport', text: zoneButtonsSource(zk) });
    const vz = ZLIST.filter((z) => has('fire.panel.vent_' + z.key + '_key') && ops.equip.get('bnd.room.' + z.key + '_hullvent'));
    if (vz.length) P.push({ id: 'plant.vent_keys', name: 'vent_keys', host: 'ctl.lifesupport', subsystem: 'lifesupport', text: ventKeysSource(vz) });
    if (has('water.transfer.start_button') && has('water.transfer.source_selector') && has('water.transfer.target_selector')) P.push({ id: 'plant.water_transfer_start', name: 'water_transfer_start', host: 'ctl.water', subsystem: 'water', text: transferPanelSource() });
    if (has('water.transfer.stop_button')) P.push({ id: 'plant.water_transfer_stop', name: 'water_transfer_stop', host: 'ctl.water', subsystem: 'water', text: TRANSFER_STOP });
    return P;
  }
  // Note: installs every program of this part the store lacks (fresh run or a pre-§12 save); an installed revision, including the player's, is never replaced.
  function installProgramsA() {
    const P = ops.prog;
    if (!P || typeof P.install !== 'function' || !P.controllerSupport) return [];
    const out = [];
    for (const d of aPrograms()) {
      let have = null;
      try { have = P.get(d.id); } catch (e) { have = null; }
      if (have) { if (typeof P.upgradeFactory === 'function') P.upgradeFactory(Object.assign({ by: 'installation record' }, d)); continue; }
      try { const r = P.install(Object.assign({ terminals: [], rev: 1, by: 'installation record' }, d)); if (r && r.ok === false) H.warn('plant: install ' + d.id + ' refused'); else out.push(d.id); } catch (e) { H.warn('plant: install ' + d.id + ' threw ' + e.message); }
    }
    A_LIVE.tick = -1;
    return out;
  }
  // Note: a device operation that is a program entry point: invoke the installed procedure (operands args) and complete the op from its run; without the program nothing acts.
  function aEntry(o, pid, args, errCode) {
    const P = ops.prog;
    if (!aLive(pid) || !P || typeof P.invoke !== 'function') { reject(o, errCode, 'no installed program ' + pid); return; }
    const og = (o && o.origin) || {};
    const r = P.invoke(pid, { args, ctx: { event: og.event || null, source: og.local || og.terminal || og.host || o.device, device: o.device, terminal: og.terminal || null, program: og.program || null, run: og.run || null, rev: og.rev || null }, name: o.member ? o.member.toUpperCase() : 'REQUEST', by: o.device, policy: 'BUSY' });
    if (!r.ok) { reject(o, r.code === 'R-RUN-0006' ? errCode : r.code || errCode, pid + ' not started: ' + (r.note || r.code)); return; }
    startJob(o, 'prog_entry', { pid, run: r.runId, queued: !!r.queued, err: errCode, t1: ops.clock.t });
  }
  // Note: the operation ends with its run: done unless the run failed or reported one of the operation's documented error codes.
  JOBS.prog_entry = (j) => {
    const R = ops.runs && typeof ops.runs.get === 'function' ? ops.runs.get(j.run) : null;
    if (!R) { if (ops.clock.t - j.t1 > 600) endJob(j, { status: 'failed', error: { code: j.err, detail: 'run ' + j.run + ' not found' } }); return; }
    if (R.status === 'running' || R.status === 'waiting') return;
    const o = ops.op.get(j.op), errs = (o && o.member && (memberDecl(REG.get(o.device) ? REG.get(o.device).codes : [], o.member) || {}).errors) || [j.err];
    const rep = ops.diag.log((d) => d.run === j.run && errs.includes(d.code));
    const last = rep.length ? rep[rep.length - 1] : null;
    if (R.status === 'done' && !last) { endJob(j, { status: 'done', note: j.pid.replace(/^plant\./, '') + ' ' + j.run + ' done' }); return; }
    const code = last ? last.code : (R.diag && R.diag.code && errs.includes(R.diag.code) ? R.diag.code : j.err);
    endJob(j, { status: 'failed', error: { code, detail: (last && last.detail) || (R.diag && (R.diag.detail || R.diag.code)) || R.status + ' ' + j.run } });
  };

  // ================================================================ WATER
  const TANKS = {
    'water.potable': { label: 'Potable water tank', cap: 300000, init: 240000, sector: 4 },
    'water.grey': { label: 'Grey water tank', cap: 60000, init: 12000, sector: 4 },
    'water.condensate': { label: 'Condensate tank', cap: 40000, init: 8000, sector: 4 },
    'water.reservoir': { label: 'Garden reservoir (springs and river)', cap: 4000000, init: 3000000, sector: 'garden' },
    'water.reserve': { label: 'Reserve water tank', cap: 1000000, init: 900000, sector: 2 },
  };
  const SOIL_CAP = 100000000; // Note: garden root-zone water at field capacity (L).
  const DRIP_CAP = 65; // Note: C12-PLANT-E: drip header flow (L/s) at full valve opening and full irrigation pump speed.
  function waterTick(dt) {
    const W = S.water, T = W.tanks, h = ops.clock.shipHour();
    // Note: the one living person: ~9 kg/day potable use → grey; the rest leaves as vapour/metabolic water.
    if (S.player.alive) { const use = (9 / 86400) * dt; const u = Math.min(use, T['water.potable'].L); T['water.potable'].L -= u; T['water.grey'].L += u * 0.9; W.ledger.used += u; }
    // Note: condensate → grey (gravity drain).
    const cd = Math.min(T['water.condensate'].L, 0.2 * dt); T['water.condensate'].L -= cd; T['water.grey'].L += cd;
    // Note: treatment (WPA): grey → potable at 0.06 L/s, 2 % brine loss.
    // Note: C12-PLANT-A: the processor runs on its run command (written by the installed water_treatment program) while supplied and fed.
    const tr = REG.get('water.treatment');
    const trOn = !!W.valves['water.treatment'].run && tr.load.powered() && T['water.grey'].L > 1;
    W.treatFlow = trOn ? 0.06 : 0;
    if (trOn) { const q = Math.min(0.06 * dt, T['water.grey'].L); T['water.grey'].L -= q; T['water.potable'].L += q * 0.98; W.ledger.brine += q * 0.02; W.ledger.treated += q; }
    tr.load.setDemand(trOn ? 30 : 2);
    // Note: C12-PLANT-E: irrigation through the drip header valve (65 L/s at full opening) and the misting header valve, both at the irrigation pump's pressure; plant.garden_irrigation decides pump speed and openings.
    const pI = S.pumps['water.pump_irrigation'];
    let drip = DRIP_CAP * sat(fin(W.dripPos, 0.4));
    const env = sat(fin(W.mistPos, 0));
    W.lastMist = env;
    let mist = 0;
    for (let k = 0; k < 12; k++) { const v = W.valves['water.mast_' + String(k).padStart(2, '0')]; const on = v.enabled && REG.get('water.mast_' + String(k).padStart(2, '0')).load.powered(); v.out = on ? env * pI.actual : 0; mist += v.out * 6; }
    drip *= pI.actual;
    let flow = drip + mist;
    const avail = T['water.reservoir'].L / dt;
    if (flow > avail) { const f = avail / flow; drip *= f; mist *= f; flow = avail; }
    T['water.reservoir'].L -= flow * dt; W.soil += flow * dt; W.ledger.irrigated += flow * dt;
    W.irrFlow = flow; W.dripFlow = drip; W.mistFlow = mist;
    // Note: drainage above field capacity returns to the reservoir.
    if (W.soil / SOIL_CAP > 0.6) { const q = (W.soil - 0.6 * SOIL_CAP) * sat(dt / 21600); W.soil -= q; T['water.reservoir'].L += q; W.ledger.drained += q; }
    // Note: fountains recirculate their basins (no fresh water); basin evaporation goes to garden air.
    for (let k = 0; k < 6; k++) { const id = 'water.fountain_' + k; const p = S.pumps[id]; const ev = 0.002 * p.actual * dt; T['water.reservoir'].L -= ev; addGardenVapour(ev); W.ledger.evaporated += ev; W.ledger.fountainEvap = fin(W.ledger.fountainEvap, 0) + ev; }
    // Note: tank transfers (op) run in the jobs phase.
    for (const [id, t] of Object.entries(T)) { const cap = TANKS[id].cap; if (t.L > cap) { W.ledger.overflow += t.L - cap; t.L = cap; } if (t.L < 0) t.L = 0; }
    if (T['water.potable'].L < 0.1 * TANKS['water.potable'].cap) raiseOnce('potlow', 'E-WTR-0501', 'water.potable', Math.round(T['water.potable'].L) + ' L'); else clearLatch('potlow');
    if (T['water.reservoir'].L < 0.1 * TANKS['water.reservoir'].cap) raiseOnce('reslow', 'E-WTR-0501', 'water.reservoir', Math.round(T['water.reservoir'].L) + ' L'); else clearLatch('reslow');
  }
  function addGardenVapour(kg) { const g = comp('atm.garden'); g.n[3] += kg / MW[3]; }
  // Note: C12-PLANT-A: transfer manifold physics: the transfer pump moves up to 5 L/s from the tanks whose suction valve is open into those whose fill valve is open (each side in proportion to its openings); no open path on either side, no flow.
  const xferState = () => S.water.xfer || (S.water.xfer = { suc: {}, fill: {}, delivered: 0 });
  function xferTick(dt) {
    const X = xferState(), p = S.pumps['water.pump_transfer'];
    if (!p || !(p.actual > 1e-3)) return;
    const T = S.water.tanks;
    let sa = 0, fa = 0;
    for (const id in X.suc) if (T[id] && X.suc[id] > 0 && T[id].L > 0) sa += X.suc[id];
    for (const id in X.fill) if (T[id] && X.fill[id] > 0) fa += X.fill[id];
    if (!(sa > 0 && fa > 0)) return;
    const q = 5 * p.actual * Math.min(1, sa, fa) * dt;
    let took = 0;
    for (const id in X.suc) { if (!(X.suc[id] > 0) || !T[id]) continue; const x = Math.min(T[id].L, (q * X.suc[id]) / sa); T[id].L -= x; took += x; }
    for (const id in X.fill) { if (!(X.fill[id] > 0) || !T[id]) continue; T[id].L += (took * X.fill[id]) / fa; }
    X.delivered += took;
  }
  // Note: HACK: transitional native copy of the installed water_transfer procedure (same valve line-up and stop conditions).
  JOBS.wtr_transfer = (j) => {
    const X = xferState(), T = S.water.tanks, p = S.pumps['water.pump_transfer'];
    if (j.start === undefined) { j.start = X.delivered; X.suc[j.from] = 1; X.fill[j.to] = 1; p.local = 100; p.cmdT = ops.clock.t; }
    const moved = X.delivered - j.start;
    const o = ops.op.get(j.op);
    if (o) o.progress = sat(moved / j.vol);
    const stop = (patch) => { X.suc[j.from] = 0; X.fill[j.to] = 0; p.local = 0; endJob(j, patch); };
    if (moved >= j.vol - 0.5) { stop({ status: 'done', result: ops.qty('VOLUME', moved, 'L'), note: Math.round(moved) + ' L transferred' }); return; }
    if (ops.clock.t - j.t0 > 10 && (T[j.from].L <= 0.5 || TANKS[j.to].cap - T[j.to].L <= 0.5 || p.actual < 0.05)) stop({ status: 'failed', error: { code: 'E-WTR-0502', detail: Math.round(moved) + ' of ' + Math.round(j.vol) + ' L delivered' } });
  };

  // ================================================================ WATER: garden water cycle (FIX-F5)
  // Note: FIX-F5: SPEC 11.5 topology: cap condensers → dew gutters (2) → spring basins (6) → plateau reach → big fall → treads 7…0 (terrace falls 7…1) → valley run → river; spring lift pumps return river water to the basins.
  // Note: the garden reservoir is the river's live storage above the intake sills (the dead pool below them stays in the bed); every reach counts only the water above its weir crest.
  // Note: layout copied from 50-garden (TB, TH, PLAT, WATER_RHO, STREAMS, riverY/riverW); tests/fix-f5-water-browser.js compares the copy with H.garden.
  const GW = (() => {
    const R0 = C.GARDEN_RHO0, RS = C.SPHERE_INNER, W2 = C.OMEGA * C.OMEGA, TAU = C.TAU, DEG = Math.PI / 180;
    const shell = (y) => Math.sqrt(Math.max(0, RS * RS - y * y));
    const TB = [120, 130, 140, 150, 160, 170, 180, 190];
    const TH = TB.map((b, i) => R0 - shell(i < 7 ? TB[i + 1] : 205) + 2);
    const PLAT = R0 - shell(250) + 1;
    const BENDS = [100 * DEG, 250 * DEG, 330 * DEG];
    const bendK = (th) => { let k = 0; for (const b of BENDS) { const d = H.M.angleDiff(th, b) / 0.06; k += Math.exp(-d * d); } return k; };
    const riverY = (th) => 45 * Math.cos(6 * th) + 8 * Math.sin(13 * th + 1.1);
    const riverDY = (th) => -270 * Math.sin(6 * th) + 104 * Math.cos(13 * th + 1.1);
    const riverW = (th) => 13 + 3 * Math.sin(5 * th + 0.7) + 5 * bendK(th);
    const rhoRiver = R0 - 2, rhoPlat = R0 - PLAT, rhoSpring = rhoPlat - 0.5;
    const g = (rho) => W2 * rho;
    // Note: free overfall at every crest: Q = CW·b·√g·H^1.5 (critical depth 2/3 H at the brink), g = Ω²ρ of the spin frame at that crest.
    const CW = 0.55;
    // Note: design flow 0.1 m³/s per stream: its brink speed over a 2.4 m terrace lip at 1.9 m/s² is the 0.6 m/s the terrace falls are built with.
    const streamQ = 0.1;
    const node = (A, b, rho, name) => ({ A, b, rho, name, c: CW * b * Math.sqrt(g(rho)) });
    const basin = node(Math.PI * 1.8 * 1.8, 3, rhoSpring, 'spring basin');
    const streams = [[12, 1], [132, 1], [252, 1], [42, -1], [162, -1], [282, -1]].map(([d, sgn]) => {
      const th = d * DEG, yEnd = riverY(th) + sgn * (riverW(th) / 2 - 1);
      const R = [node(3 * (245.5 - 204), 7, rhoPlat, 'plateau')];
      for (let i = 7; i >= 0; i--) R.push(node(3 * (i === 7 ? 12 : 10), i ? 2.4 : 3, R0 - TH[i], 'tread ' + i));
      const valley = Math.max(10, Math.abs(sgn * 120 - yEnd));
      R.push(node(3 * valley, 3, rhoRiver, 'valley run'));
      return { th, sgn, side: sgn > 0 ? 0 : 1, R, len: 246 - sgn * yEnd };
    });
    const hOf = (n, q) => Math.pow(Math.max(q, 0) / n.c, 2 / 3);
    // Note: lift per stream: spin-frame potential Ω²(ρr² − ρs²)/2 from the river surface to the basin rim; Coriolis on the rising water is normal to its velocity and does no work.
    const phi = (W2 * (rhoRiver * rhoRiver - rhoSpring * rhoSpring)) / 2;
    // Note: riser DN300 HDPE, 260 m equivalent length, Darcy f 0.014 (Re ≈ 4e5), exit loss one velocity head.
    const Dp = 0.3, vP = streamQ / ((Math.PI * Dp * Dp) / 4);
    const hf = (0.014 * (260 / Dp) * vP * vP) / 2 + (vP * vP) / 2;
    const eD = phi + hf, eSh = 1.25 * eD, kP = (eSh - eD) / (streamQ * streamQ), rP = hf / (streamQ * streamQ);
    const liftKW = (streamQ * 1000 * eD) / 0.66 / 1000;
    // Note: river loop: path length, mean width and the built surface speed field (0.7 m/s, 0.3 m/s in the bends) averaged along the path.
    let L = 0, wS = 0, vS = 0;
    for (let i = 0; i < 720; i++) { const th = ((i + 0.5) / 720) * TAU, ds = (Math.hypot(rhoRiver, riverDY(th)) * TAU) / 720; L += ds; wS += riverW(th) * ds; vS += (0.7 - 0.4 * Math.min(1, bendK(th))) * ds; }
    const wM = wS / L, riverV = vS / L, dM = 1.2, Ar = wM * dM, Rh = Ar / (wM + 2 * dM);
    // Note: a level loop has no gravity head: bed friction (Manning n 0.03, +25 % bend losses) must be made up by circulation boosters.
    const eF = (g(rhoRiver) * 0.03 * 0.03 * riverV * riverV * L * 1.25) / Math.pow(Rh, 4 / 3);
    const boosterKW = (riverV * Ar * 1000 * eF) / 3 / 0.55 / 1000;
    let aStream = 0;
    for (const s of streams) aStream += 3 * s.len;
    let aFall = 2 * 7 * (PLAT - TH[7]);
    for (let i = 1; i < 8; i++) aFall += 2 * 2.4 * (TH[i] - TH[i - 1]);
    return { streams, basin, hOf, phi, hf, eD, eSh, kP, rP, liftKW, streamQ, riverV, L, wM, Ar, eF, boosterKW, rhoRiver, rhoSpring, rhoPlat, TH, PLAT, tauG: 600, aOpen: L * wM + 1260 + aStream, aFall };
  })();
  // Note: pump curve e = eSh·n² − kP·Q² against the system e = φ + rP·Q²; below n = √(φ/eSh) ≈ 0.87 the pump cannot lift at all (the check valve holds the riser).
  function liftQ(n) { const e = GW.eSh * n * n - GW.phi; return e > 0 ? Math.sqrt(e / (GW.kP + GW.rP)) : 0; }
  const weirQ = (n, s) => (s > 0 ? n.c * Math.pow(s / n.A, 1.5) : 0);
  // Note: one storage above a crest: linearised backward Euler of ds/dt = qin − c(s/A)^1.5 (stable at any step); returns the outflow volume, so mass balances exactly.
  function reachStep(arr, j, n, vin, dt) {
    const s = arr[j], q = weirQ(n, s), dq = s > 1e-9 ? (1.5 * q) / s : 0;
    const sn = Math.max(0, s + (vin - q * dt) / (1 + dt * dq));
    arr[j] = sn;
    return s + vin - sn;
  }
  function freshCycle() {
    const Q = GW.streamQ, dew = 0.008;
    const st = (n, q) => n.A * GW.hOf(n, q);
    return {
      gutter: [3 * dew * GW.tauG, 3 * dew * GW.tauG],
      basin: GW.streams.map(() => st(GW.basin, Q + dew)), qs: GW.streams.map(() => Q + dew), lift: GW.streams.map(() => Q),
      reach: GW.streams.map((s) => s.R.map((n) => st(n, Q + dew))), q: GW.streams.map((s) => s.R.map(() => Q + dew)),
      v: GW.riverV, evap: 0,
    };
  }
  function gardenCycleTick(dt) {
    const W = S.water, Y = W.cyc, R = W.tanks['water.reservoir'], cap = TANKS['water.reservoir'].cap;
    // Note: C12-PLANT-E: pump speeds come from their drive references (plant.garden_water_cycle); only the hydraulics are native.
    // Note: intake suction: vortexing below 4 % of the live storage, intakes uncovered at 1 %.
    const fs = sat((R.L / cap - 0.01) / 0.03);
    let lift = 0;
    for (let k = 0; k < 6; k++) { const p = S.pumps['water.spring_pump_' + k]; Y.lift[k] = fs * liftQ(p.actual); lift += Y.lift[k]; }
    // Note: cycle storages and flows are m³ and m³/s; tanks are litres.
    const lim = lift * dt * 1000 > R.L ? R.L / (lift * dt * 1000) : 1;
    R.L -= lift * dt * lim * 1000;
    const gin = [0, 0];
    for (let s = 0; s < 2; s++) { const o = Y.gutter[s] * (1 - Math.exp(-dt / GW.tauG)); Y.gutter[s] -= o; gin[s] = o / 3; }
    let wet = 0;
    for (let k = 0; k < 6; k++) {
      const st = GW.streams[k], rr = Y.reach[k], qq = Y.q[k];
      Y.lift[k] *= lim;
      let v = reachStep(Y.basin, k, GW.basin, Y.lift[k] * dt + gin[st.side], dt);
      Y.qs[k] = weirQ(GW.basin, Y.basin[k]);
      for (let j = 0; j < st.R.length; j++) { v = reachStep(rr, j, st.R[j], v, dt); qq[j] = weirQ(st.R[j], rr[j]); }
      R.L += v * 1000;
      wet += Math.min(1.5, qq[0] / GW.streamQ);
    }
    // Note: open-water evaporation (pool formula (25 + 19u)(xs − x)/3600 kg/m²s, u 0.5 m/s) from river, wetland, streams and the wetted fall sheets; it leaves the river storage for the garden air.
    const c = comp('atm.garden'), P = cP(c), pv = pp(c, 3), ps = psat(c.T - K0);
    const xs = (0.622 * ps) / Math.max(1, P - ps), xa = (0.622 * pv) / Math.max(1, P - pv);
    const ev = Math.min(R.L, Math.max(0, ((25 + 19 * 0.5) * (xs - xa)) / 3600) * (GW.aOpen + (GW.aFall * wet) / 6) * dt);
    R.L -= ev; addGardenVapour(ev); W.ledger.surfaceEvap = fin(W.ledger.surfaceEvap, 0) + ev; W.ledger.evaporated += ev; Y.evap = ev / dt;
    // Note: river momentum over the loop: dv/dt = (booster head − bed friction)/L; a stopped booster's propeller adds drag, so the current decays over minutes.
    const vr = Y.v / GW.riverV;
    let ep = 0;
    for (let b = 0; b < 3; b++) { const p = S.pumps['water.river_booster_' + b]; ep += (1.6 * p.actual * p.actual - 0.6 * vr * Math.abs(vr)) / 3; }
    Y.v += (dt * GW.eF * (ep - vr * Math.abs(vr))) / GW.L;
  }
  // Note: lift-pump input power (after pumpTick's affinity estimate): churning 0.35·n³ plus the delivered hydraulic share, 0.05 kW drive standby.
  function liftDemand() {
    const Y = S.water.cyc;
    for (let k = 0; k < 6; k++) {
      const id = 'water.spring_pump_' + k, n = S.pumps[id].actual, q = Y.lift[k];
      REG.get(id).load.setDemand(0.05 + GW.liftKW * (0.35 * n * n * n + (0.65 * q * Math.max(0, GW.eSh * n * n - GW.kP * q * q)) / (GW.streamQ * GW.eD)));
    }
  }

  // ================================================================ LIGHTING and OPTICS
  const LIGHTS = {
    'lighting.ring_s1': { area: 'ring.s1', bus: 's1', kW: 400, lux: 350, sched: 'ship_day' },
    'lighting.ring_s2': { area: 'ring.s2', bus: 's2', kW: 400, lux: 350, sched: 'ship_day' },
    'lighting.ring_s3': { area: 'ring.s3', bus: 's3', kW: 400, lux: 350, sched: 'ship_day' },
    'lighting.ring_s4': { area: 'ring.s4', bus: 's4', kW: 400, lux: 350, sched: 'ship_day' },
    'lighting.ring_s5': { area: 'ring.s5', bus: 's5', kW: 400, lux: 350, sched: 'ship_day' },
    'lighting.ring_s6': { area: 'ring.s6', bus: 's6', kW: 400, lux: 350, sched: 'ship_day' },
    'lighting.core': { area: 'core', bus: 's1', kW: 25, lux: 300, sched: 'always', level: 70 },
    'lighting.garden': { area: 'garden', bus: 'garden', kW: 200, lux: 40, sched: 'night_only', level: 60 },
    'lighting.spokes': { area: 'spokes', bus: 'spokes', kW: 60, lux: 200, sched: 'always', level: 80 },
    'lighting.crop_bays': { area: 'crop', bus: 's3', kW: 420, lux: 25000, sched: 'crop_16h' },
  };
  const LIGHT_OF_AREA = { core: 'lighting.core', garden: 'lighting.garden', crop: 'lighting.crop_bays', spokes: 'lighting.spokes' };
  // Note: schedule demand 0..1 of a lighting schedule at ship hour h given the natural light fraction.
  function schedDemand(sched, h, natural) {
    const day = shipLight(h);
    switch (sched) {
      case 'ship_day': return Math.max(0.4 * (1 - day), sat(day - natural));
      case 'always': return 1;
      case 'night_only': return 1 - day;
      case 'crop_16h': return h >= 6 && h < 22 ? 1 : 0;
      case 'crop_12h': return h >= 7 && h < 19 ? 1 : 0;
      default: return 0;
    }
  }
  function naturalFor(area) {
    const sun = S.power.sun;
    if (area === 'garden') return sun * S.optics['optics.primary_mirror'].delivered;
    if (/^ring\./.test(area)) { const k = +area.slice(6); return sun * S.optics['optics.ring_mirror'].delivered * (1 - 0.7 * S.optics['optics.shutters_s' + k].delivered); }
    return 0;
  }
  // Note: C12-PLANT-E: the dimmers deliver their level_request (LAMP_DRV, written by plant.lighting_<area>); l.normal is only the design schedule that the renderer's own lamp curve is divided by (world.lighting).
  function lightingTick() {
    const h = ops.clock.shipHour();
    for (const [id, Lp] of Object.entries(LIGHTS)) {
      const l = S.lights[id], d = REG.get(id);
      const nat = naturalFor(Lp.area);
      // Note: first tick of a run only: dimmers are found where the design schedule leaves them.
      if (!Number.isFinite(l.req)) l.req = schedDemand(l.schedule, h, nat) * (l.level / 100);
      l.normal = schedDemand(LIGHTS[id].sched, h, nat) * ((LIGHTS[id].level || 100) / 100);
      const powered = d.load.powered();
      l.out = powered ? sat(l.req) * l.cond : 0;
      d.load.setDemand(Lp.kW * l.out + 1);
      l.nat = nat;
      if (!powered && l.req > 0.05) raiseOnce('lgt:' + id, 'E-LGT-0601', id, 'no supply'); else clearLatch('lgt:' + id);
    }
  }
  const OPT_KW = {};
  // Note: optics: mirrors follow their mode with a slew; the schedule turns facets edge-on at ship night (SPEC §11.1).
  function opticsTick(dt) {
    const h = ops.clock.shipHour();
    for (const [id, o] of Object.entries(S.optics)) {
      const d = REG.get(id);
      const powered = d && d.load ? d.load.powered() : true;
      // Note: C12-PLANT-E: the drive slews to its position_request (OPT_DRV, written by plant.optics_schedule).
      if (!Number.isFinite(o.req)) o.req = /shutters/.test(id) ? (o.mode === 'deploy' ? 1 : 0) : o.mode === 'open' ? 1 : o.mode === 'park' ? 0 : shipLight(h);
      const target = sat(o.req);
      const was = o.pos;
      if (powered && o.cond > 0.05) o.pos += clamp(target - o.pos, -dt / (/shutters/.test(id) ? 120 : 600), dt / (/shutters/.test(id) ? 120 : 600));
      // Note: drives draw full power only while slewing; the primary mirror also tracks the sun continuously.
      if (d && d.load) d.load.setDemand(OPT_KW[id] * (Math.abs(o.pos - was) > 1e-6 ? 1 : id === 'optics.primary_mirror' && o.mode !== 'park' ? 0.25 : 0.03));
      o.err = Math.abs(target - o.pos) * 45 + (1 - o.cond) * 3;
      o.delivered = /shutters/.test(id) ? o.pos : o.pos * o.cond;
      if (!/shutters/.test(id) && o.err > 5 && o.mode !== 'park') raiseOnce('opt:' + id, 'E-LGT-0602', id, 'error ' + o.err.toFixed(1) + ' deg'); else clearLatch('opt:' + id);
    }
  }

  // ================================================================ BIOSPHERE
  function bioTick(dt) {
    const B = S.bio, g = comp('atm.garden');
    const lightNat = naturalFor('garden');
    const lightArt = S.lights['lighting.garden'].out * 0.05;
    const light = sat(lightNat + lightArt);
    // Note: PPFD 1.0 ≈ 450 µmol/m²/s at the canopy; DLI as a 24 h exponential average (mol/m²/d).
    const inst = light * 450 * 86400 / 1e6;
    B.dli += ((inst - B.dli) * dt) / 86400;
    const pCO2 = pp(g, 2), pO2 = pp(g, 1), tc = g.T - K0;
    const fanOk = S.lights && REG.get('garden.fans').load.powered() && fin(B.fanN, 1) > 0.3 ? 1 : 0;
    const co2f = sat(pCO2 / 0.06);
    const q10 = Math.pow(2, (tc - 22) / 10);
    // Note: gas exchange (mol/s): photosynthesis ∝ light × health × CO2 availability; respiration (soil + plants) ∝ temperature.
    const gpp = 5.7 * light * B.health * co2f * sat(B.soilStressFree);
    const resp = 2.05 * (0.5 + 0.5 * B.health) * q10;
    g.n[2] += (resp - gpp) * dt; g.n[1] += (gpp - resp) * dt;
    if (g.n[2] < 0) g.n[2] = 0;
    B.gpp = gpp; B.resp = resp;
    // Note: evapotranspiration moves soil water into garden air (≈ 68 L/s at full light and health).
    const et = Math.min(58 * (0.15 + 0.85 * light) * B.health * sat(S.water.soil / SOIL_CAP / 0.3) * dt, S.water.soil);
    S.water.soil -= et; addGardenVapour(et); S.water.ledger.evaporated += et;
    B.et = et / dt;
    // Note: care robots: routine factor on the health target.
    const careOn = B.care_routine !== 'off' && REG.get('garden.care').load.powered() && hostAlive('ctl.garden');
    const care = careOn ? (B.care_routine === 'standard' ? 1 : 0.96) : 0.88;
    if (!careOn) raiseOnce('care', 'E-BIO-0702', 'garden.biome', 'care routine not running'); else clearLatch('care');
    const m = S.water.soil / SOIL_CAP;
    const fLight = sat(B.dli / 12), fWater = sat((m - 0.2) / 0.2) * (m > 0.85 ? 0.85 : 1), fAir = Math.min(sat(pCO2 / 0.04), sat((pO2 - 8) / 6), fanOk ? 1 : 0.8), fTemp = sat((tc - 4) / 8) * sat((42 - tc) / 8);
    B.soilStressFree = fWater;
    const factors = { light: fLight, water: fWater, air: fAir, temperature: fTemp, care };
    let worst = 'none', wv = 0.999;
    for (const [k, v] of Object.entries(factors)) if (v < wv) { wv = v; worst = k; }
    B.stress = worst;
    const target = Math.min(fLight, fWater, fAir, fTemp) * care * 0.95;
    const tau = target < B.health ? 14 * 86400 : 30 * 86400;
    B.health += ((target - B.health) * dt) / tau;
    if (target < 0.8) raiseOnce('bio', 'E-BIO-0701', 'garden.biome', 'stress ' + worst); else if (target > 0.85) clearLatch('bio');
    // Note: crop bays: grow light photoperiod (DLI from the crop lighting) and irrigation from the potable loop (small).
    const cl = S.lights['lighting.crop_bays'].out;
    B.cropDli += ((cl * 500 * 86400 / 1e6 - B.cropDli) * dt) / 86400;
    const cT = sat(B.cropDli / 20) * (careOn ? 1 : 0.9) * 0.97;
    B.crop += ((cT - B.crop) * dt) / (cT < B.crop ? 7 * 86400 : 20 * 86400);
  }

  // ================================================================ RADIATION
  function doseRate(cid) {
    const c = COMPS[CIDX[cid]];
    if (!c) return 0;
    const f = flux();
    let sS = c.sShield;
    if (cid === 'atm.home_core' && S.refuge.mode === 'shelter' && partSealed('bnd.home_core_portal')) sS *= 0.4;
    return f.gcr * c.gShield + f.spe * sS;
  }
  function radTick(dt) {
    for (const [id, m] of Object.entries(S.radmon)) {
      const d = REG.get(id);
      if (!d.load.powered() || m.cond <= 0) continue;
      const f = flux(), c = COMPS[CIDX[RADMON[id].comp]];
      const meas = RADMON[id].exterior ? f.gcr * 0.8 + f.spe : f.gcr * c.gShield * 0.8 + f.spe * c.sShield;
      m.sat = meas > 10000;
      m.rate = Math.min(meas, 10000) * m.cond;
      m.acc += (m.rate * dt) / 3600 / 1000;
      if (m.rate > m.alarm_threshold) raiseOnce('radalarm:' + id, 'E-RAD-0801', id, Math.round(m.rate) + ' uSv/h'); else if (m.rate < m.alarm_threshold * 0.8) clearLatch('radalarm:' + id);
      if (m.sat) raiseOnce('radsat:' + id, 'E-RAD-0802', id, 'saturated'); else clearLatch('radsat:' + id);
    }
  }
  const RADMON = {};
  // Note: a reading derived from a sensor inherits that sensor's value, time and quality (a dead or unpowered monitor is stale or none, never good).
  function derivedFrom(sensorId, field) {
    const d = ops.equip.get(sensorId), s = d && d.impl && d.impl.read ? d.impl.read(field) : null;
    if (!s) return { __v: null, q: 'none', t: -Infinity, note: sensorId + ' unavailable' };
    return { __v: s.v, q: s.quality, t: s.t, note: s.note };
  }

  // ================================================================ PLAYER hazards and SHIP LOSS
  function compartmentAt(p) {
    if (!p || !Number.isFinite(p[0])) return 'atm.lobby_a';
    const z = H.zone && H.zone.at ? H.zone.at(p) : 'ring';
    const th = wrapTau(Math.atan2(p[2], p[0]));
    if (z === 'garden') return 'atm.garden';
    if (z === 'spoke') return 'atm.spoke_' + L6[H.zone.nearestSpoke(th)];
    if (z === 'ring') {
      const hc = C.HOME_CORE, rho = Math.hypot(p[0], p[2]);
      const rm = roomAt(th, rho, p[1]);
      if (rm) return rm;
      if (rho > C.R_FLOOR + 1 && th >= hc.theta[0] && th <= hc.theta[1]) return 'atm.home_core';
      const ch = th / C.CHUNK_DTHETA;
      const i = ((Math.floor((ch - 4) / 8) % 12) + 12) % 12;
      return cellAfterGate(i);
    }
    // Note: other interior volumes (central lift node, spindle, cupola) are pressurised; the player cannot reach vacuum in this build.
    return p[1] < -250 ? 'atm.spindle' : 'atm.garden';
  }
  // Note: HAZ-SIM: walkable fire zones by their layout rectangles (arc position, axial y, radial band).
  function roomAt(th, rho, y) {
    const sA = th * C.R_FLOOR;
    for (const zz of ZLIST) {
      const r = zz.rect;
      if (!r || rho < r.r0 || rho > r.r1 || y < r.y0 || y > r.y1) continue;
      const s = sA < r.s0 - 1 && sA + CIRC_M <= r.s1 + 1 ? sA + CIRC_M : sA;
      if (s >= r.s0 && s <= r.s1) return zz.cid;
    }
    return null;
  }
  function playerPos() {
    if (S.player.place) return null;
    const P = H.player;
    return P && P.pos ? P.pos : null;
  }
  function playerComp() { return S.player.place || compartmentAt(playerPos()); }
  function exposureOf(cid, zh) {
    const c = comp(cid);
    if (!c) return null;
    const a = airOf(cid);
    const r = { compartment: cid, pressureKPa: cP(c), ppO2: pp(c, 1), ppCO2: pp(c, 2), tempC: c.T - K0, doseRate: doseRate(cid), coPpm: a.coPpm, nh3Ppm: a.nh3Ppm, smoke: odOf(a.soot) };
    // Note: SMOKE-LAYER: in a layered room a person breathes the layer at head height zh (m above the floor).
    if (c.lay && Number.isFinite(zh)) { const h = layerAir(cid, zh); r.ppO2 = h.ppO2; r.ppCO2 = h.ppCO2; r.tempC = h.T - K0; r.coPpm = h.coPpm; r.nh3Ppm = h.nh3Ppm; r.smoke = odOf(h.soot); r.headZ = zh; r.inLayer = h.upper; }
    return r;
  }
  // Note: SMOKE-LAYER: head height above the room floor: the feet's height (platforms) plus the eye height (1.65 m standing, lower seated).
  function headZ(cid) {
    const P = H.player, eye = P && Number.isFinite(P.eyeHeight) ? P.eyeHeight : C.EYE_HEIGHT || 1.65, p = playerPos(), hz = heightIn(cid, p);
    return (Number.isFinite(hz) ? clamp(hz, 0, 3) : 0) + eye;
  }
  // Note: HOTFIX: model-fault guard. A non-finite value (NaN from a missing save field, a bad input or a debug jump) poisons every connected compartment within a tick; comparisons with NaN are false, so the ship-loss test read it as "nothing survivable" while player hazards saw nothing (notes/ops-hotfix.md).
  const GOOD_W = 9;
  let goodBuf = null, goodOk = false, restoreHoldUntil = -Infinity, refsOf = null, compRefs = null;
  const guardLatch = new Set();
  function guardReport(key, msg) { if (guardLatch.has(key)) return; guardLatch.add(key); H.error('plant model fault: ' + msg); }
  const finiteN = (v) => typeof v === 'number' && Number.isFinite(v);
  function compFinite(s) { return !!s && finiteN(s.T) && s.T > 0 && Array.isArray(s.n) && s.n.length === 4 && s.n.every(finiteN) && (s.breach === undefined || finiteN(s.breach)) && Array.isArray(s.x) && s.x.length === 3 && s.x.every(finiteN); }
  // Note: repairs a poisoned compartment from the last all-finite tick; without one (right after a restore), from its zone's finite neighbours or nominal air.
  function repairComp(i) {
    const c = COMPS[i], s = S.comp[c.id] || (S.comp[c.id] = { id: c.id, T: NaN, n: [], breach: 0, leakAlarm: false });
    if (!Array.isArray(s.n)) s.n = [];
    if (!Array.isArray(s.x) || s.x.length !== 3) s.x = [0, 0, 0];
    if (goodOk) { const o = i * GOOD_W; s.T = goodBuf[o]; for (let k = 0; k < 4; k++) s.n[k] = goodBuf[o + 1 + k]; s.breach = goodBuf[o + 5]; for (let k = 0; k < 3; k++) s.x[k] = goodBuf[o + 6 + k]; return; }
    for (let k = 0; k < 3; k++) if (!finiteN(s.x[k]) || s.x[k] < 0) s.x[k] = 0;
    if (!(finiteN(s.T) && s.T > 0)) {
      let sum = 0, cnt = 0;
      for (const o of COMPS) { const q = S.comp[o.id]; if (o.env === c.env && q && finiteN(q.T) && q.T > 0) { sum += q.T; cnt++; } }
      s.T = cnt ? sum / cnt : (c.env === 'garden' ? 23 : 22) + K0;
    }
    const nom = gasInit(c.env, s.T).map((x) => (x * 1000 * c.V) / (RG * s.T));
    for (let k = 0; k < 4; k++) if (!finiteN(s.n[k])) s.n[k] = nom[k];
    if (!finiteN(s.breach)) s.breach = 0;
  }
  // Note: full = type-checked scan (after a restore: nulls from JSON); per tick a sum test suffices (arithmetic yields NaN/Infinity, never null). The last-finite copy is taken once per second.
  function atmoGuard(full) {
    if (!S || !S.comp) return true;
    let bad = null;
    if (full || refsOf !== S.comp) { refsOf = S.comp; compRefs = COMPS.map((c) => S.comp[c.id]); }
    for (let i = 0; i < COMPS.length; i++) {
      const s = compRefs[i];
      const ok = full ? compFinite(s) : !!s && Number.isFinite(s.T + s.n[0] + s.n[1] + s.n[2] + s.n[3] + s.breach + s.x[0] + s.x[1] + s.x[2]) && s.T > 0;
      if (!ok) (bad || (bad = [])).push(i);
    }
    if (!bad) {
      if (full || ops.clock.tick % 4 === 0 || !goodOk) {
        if (!goodBuf) goodBuf = new Float64Array(COMPS.length * GOOD_W);
        for (let i = 0; i < COMPS.length; i++) { const s = compRefs[i], o = i * GOOD_W; goodBuf[o] = s.T; for (let k = 0; k < 4; k++) goodBuf[o + 1 + k] = s.n[k]; goodBuf[o + 5] = s.breach || 0; for (let k = 0; k < 3; k++) goodBuf[o + 6 + k] = s.x[k]; }
        goodOk = true;
      }
      return true;
    }
    const ids = bad.map((i) => COMPS[i].id);
    guardReport('atmo', `non-finite atmosphere state in ${ids.slice(0, 4).join(', ')}${ids.length > 4 ? ' (+' + (ids.length - 4) + ')' : ''} at t=${ops.clock.t}; restored from ${goodOk ? 'the last finite tick' : 'nominal air'} (never counted as ship loss)`);
    for (const i of bad) repairComp(i);
    refsOf = null;
    return false;
  }
  function playerGuard() {
    const pl = S && S.player;
    if (!pl) return;
    if (!finiteN(pl.health)) { guardReport('health', 'non-finite player health ' + pl.health + '; restored ' + (finiteN(pl.okHealth) ? pl.okHealth : 100)); pl.health = finiteN(pl.okHealth) ? pl.okHealth : 100; }
    if (!finiteN(pl.dose)) { guardReport('dose', 'non-finite player dose ' + pl.dose + '; restored ' + (finiteN(pl.okDose) ? pl.okDose : 0)); pl.dose = finiteN(pl.okDose) ? pl.okDose : 0; }
    pl.okHealth = pl.health; pl.okDose = pl.dose;
  }
  const finiteExp = (e) => !!e && finiteN(e.pressureKPa) && finiteN(e.ppO2) && finiteN(e.ppCO2) && finiteN(e.tempC) && finiteN(e.doseRate);
  // Note: a restore (boot or in-place) replaces S: the last-finite buffer belongs to the old state, the loaded state is checked before any tick uses it, and the ship-loss rule waits RESTORE_HOLD_S.
  const RESTORE_HOLD_S = 30;
  if (H.events && typeof H.events.on === 'function') H.events.on('ops-restored', () => {
    if (!S) return;
    goodOk = false;
    atmoGuard(true);
    playerGuard();
    restoreHoldUntil = ops.clock.t + RESTORE_HOLD_S;
  });
  // ---- FIX-F3: radiation physiology from exposure history (review F3).
  // Note: FIX-F3: lifetime effective dose (pl.dose, mSv) carries only the long-term cancer risk (ICRP 103 nominal 5.5 %/Sv); it never injures on the play timescale.
  // Note: FIX-F3: the acute radiation syndrome follows the marrow-equivalent acute dose (Gy-Eq) with sublethal repair and repopulation (14 d time constant), so protracted exposure spares and chronic GCR (~1 mSv/d) stays ~0.01 Gy-Eq.
  // Note: FIX-F3: Gy-Eq per Sv of effective dose = RBE (NCRP 132: protons 1.5, GCR mix ~1.8) / mean quality factor (SPE behind shielding ~1.4, GCR ~2.6).
  const ARS_TAU = 14 * 86400, ARS_GY_SPE = 1.5 / 1.4, ARS_GY_GCR = 1.8 / 2.6, ARS_ON = 0.7;
  // Note: FIX-F3: prodromal vomiting onset (h), latent period (d) and untreated time to death (d) vs acute dose (Gy-Eq), after the IAEA/WHO Safety Reports Series 2 ARS severity table and the CDC ARS fact sheet (haematopoietic death weeks, GI within 2 weeks, CNS within 3 days).
  const ARS_PRO_H = [[1, 3], [2, 2], [4, 1], [6, 0.5], [8, 0.2], [20, 0.1], [50, 0.05]];
  const ARS_PRO_DUR_H = [[1, 8], [2, 24], [4, 36], [8, 48], [15, 48], [30, 12], [50, 4]];
  const ARS_LATENT_D = [[1, 28], [3, 24], [5, 13], [7, 5], [10, 3], [15, 1], [30, 0.3], [50, 0.1], [100, 0.05]];
  const ARS_DEATH_D = [[2, 50], [3, 42], [4, 35], [5, 28], [6, 21], [7, 14], [8, 11], [10, 9], [15, 7], [20, 5], [30, 3.5], [50, 2.5], [100, 1.2], [200, 0.5]];
  const arsLerp = (T, d) => { if (d <= T[0][0]) return T[0][1]; for (let i = 1; i < T.length; i++) if (d <= T[i][0]) { const [d0, v0] = T[i - 1], [d1, v1] = T[i]; return Math.exp(Math.log(v0) + ((Math.log(d) - Math.log(d0)) / (Math.log(d1) - Math.log(d0))) * (Math.log(v1) - Math.log(v0))); } return T[T.length - 1][1]; };
  // Note: FIX-F3: untreated lethality as a hazard function 1 − exp(−ln2·(D/D50)^V): marrow D50 3.5 Gy (CDC), V 6; GI D50 10 Gy, V 10 (NUREG/CR-4214 form); u is the person's sensitivity quantile.
  function arsCase(D, u) {
    D = fin(+D, 0); u = clamp(fin(+u, 0.5), 0, 1);
    if (!(D >= ARS_ON)) return { gyEq: D, symptomatic: false, fatal: false, risk: 0 };
    const risk = 1 - Math.exp(-Math.LN2 * (Math.pow(D / 3.5, 6) + Math.pow(D / 10, 10)));
    const proH = arsLerp(ARS_PRO_H, D), proDurH = arsLerp(ARS_PRO_DUR_H, D), latentD = arsLerp(ARS_LATENT_D, D);
    const manifestH = proH + proDurH + latentD * 24, fatal = u < risk;
    const deathD = fatal ? Math.max(arsLerp(ARS_DEATH_D, D), manifestH / 24 + 0.5) : null;
    // Note: FIX-F3: survivors reach a nadir (cytopenia, infection risk) about 10 days into manifest illness and recover over months.
    const nadir = fatal ? 0 : clamp(100 - (8 + 70 * Math.pow(D / 3.5, 1.5)), 10, 95);
    return { gyEq: D, symptomatic: true, fatal, risk, prodromalOnsetH: proH, prodromalH: proDurH, latentD, manifestH, deathD, nadir, recoveryD: fatal ? null : 30 + 20 * D };
  }
  // Note: FIX-F3: health ceiling (0–100) and phase at s seconds after the exposure centroid.
  function arsAt(c, s) {
    if (!c.symptomatic || s < 0) return { cap: 100, phase: c.symptomatic ? 'exposed' : 'none' };
    const h = s / 3600, D = c.gyEq, pro = clamp(4 + 3 * D, 0, 45), lat = Math.min(15, 1.5 * D), latCap = 100 - lat;
    if (h < c.prodromalOnsetH) return { cap: 100, phase: 'exposed' };
    if (h < c.prodromalOnsetH + c.prodromalH) return { cap: 100 - pro * clamp((h - c.prodromalOnsetH) / 0.5, 0, 1), phase: 'prodromal' };
    if (h < c.manifestH) return { cap: latCap, phase: 'latent' };
    if (c.fatal) { const f = clamp((h - c.manifestH) / (c.deathD * 24 - c.manifestH), 0, 1); return { cap: f >= 1 ? 0 : latCap * (1 - Math.pow(f, 0.8)), phase: f >= 1 ? 'fatal' : 'manifest' }; }
    const m = (h - c.manifestH) / 24;
    if (m < 10) return { cap: latCap + (c.nadir - latCap) * (m / 10), phase: 'manifest' };
    const g = Math.exp(-(m - 10) / (c.recoveryD / 3));
    return { cap: 100 - (100 - c.nadir) * g, phase: g > 0.05 ? 'recovery' : 'recovered' };
  }
  // Note: FIX-F3: equivalent-prompt acute dose a (Gy-Eq) and its dose-weighted time b/a, both with the repair decay; the severity peak freezes the case (u drawn once, seeded from the core stream without advancing it).
  function arsDose(pl, e, cid, dt) {
    const r = pl.ars || (pl.ars = { a: 0, b: 0, peak: 0, tc: null, u: null, cid: null });
    const t = ops.clock.t;
    let g = 0;
    if (e.doseRate > 100) { const f = flux(), cc = COMPS[CIDX[cid]], gc = Math.min(e.doseRate, cc ? f.gcr * cc.gShield : 0); g = gc * ARS_GY_GCR + (e.doseRate - gc) * ARS_GY_SPE; } else g = e.doseRate * ARS_GY_GCR;
    const dD = (g * dt) / 3600 / 1e6, k = Math.exp(-dt / ARS_TAU);
    r.a = r.a * k + dD; r.b = r.b * k + dD * t;
    if (r.a > r.peak && r.a >= ARS_ON * 0.5) {
      r.peak = r.a; r.tc = r.b / r.a; r.cid = cid;
      if (!Number.isFinite(r.u)) { let x = ((ops.rng.state() ^ 0x2c1b3c6d) >>> 0) || 1; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); r.u = ((x ^ (x >>> 14)) >>> 0) / 4294967296; }
      r.case = arsCase(r.peak, r.u);
    }
  }
  function arsState(pl) {
    const r = pl.ars;
    if (!r || !r.case || !Number.isFinite(r.tc)) return { cap: 100, phase: 'none' };
    return arsAt(r.case, ops.clock.t - r.tc);
  }
  function playerTick(dt) {
    const pl = S.player;
    if (!pl.alive || ops.run.status !== 'active') return;
    playerGuard();
    const cid = playerComp();
    const zh = headZ(cid), e = exposureOf(cid, zh);
    // Note: dev/test facility: pinned exposure values override the compartment's (H.ops.player.debugExposure).
    if (pl.debugExp) Object.assign(e, pl.debugExp);
    pl.comp = cid;
    // Warning: a non-finite exposure is a model fault, never a hazard (skipped; atmoGuard reports and repairs it).
    if (!finiteExp(e)) { guardReport('exposure:' + cid, 'non-finite exposure in ' + cid + ' ' + JSON.stringify(e)); return; }
    // Note: the person breathes: 0.84 kg O2/d in, 1.0 kg CO2/d and ~2.9 kg H2O/d out.
    const c = comp(cid);
    c.n[1] = Math.max(0, c.n[1] - (0.84 / 86400 / MW[1]) * dt); c.n[2] += (1.0 / 86400 / MW[2]) * dt; c.n[3] += (2.9 / 86400 / MW[3]) * dt;
    pl.dose += (e.doseRate * dt) / 3600 / 1000;
    arsDose(pl, e, cid, dt);
    // Note: HAZ-SIM: smoke, CO, NH3 and radiant heat at the person; a PBA supplies clean breathing gas (≤ 15 min), an FFR filters smoke, CO and NH3 but not CO2 or low oxygen (≤ 90 min).
    const hz = hazardExposure(cid, playerPos(), zh);
    if (pl.debugExp) for (const k of ['coPpm', 'nh3Ppm', 'smoke', 'radiantKW']) if (k in pl.debugExp) hz[k] = pl.debugExp[k];
    for (const k of ['coPpm', 'nh3Ppm', 'smoke', 'radiantKW']) hz[k] = Math.max(0, fin(hz[k], 0));
    const mk = pl.mask || (pl.mask = { worn: false, kind: null, remainingS: 0 });
    const pba = mk.worn && mk.kind === 'pba' && mk.remainingS > 0, ffr = mk.worn && mk.kind === 'ffr' && mk.remainingS > 0;
    if (mk.worn && mk.remainingS > 0) mk.remainingS = Math.max(0, mk.remainingS - dt);
    const coI = pba ? 0 : ffr ? hz.coPpm * 0.02 : hz.coPpm, nh3I = pba ? 0 : ffr ? hz.nh3Ppm * 0.05 : hz.nh3Ppm, smokeI = pba ? 0 : ffr ? hz.smoke * 0.05 : hz.smoke;
    // Note: VAL-INTEGRATOR: the PBA delivers oxygen at ambient pressure, i.e. the alveolar O2 of air at ppO2 ≈ P − 3.7 kPa (capped at sea level); near vacuum it cannot help.
    const ppO2I = pba ? Math.min(21, Math.max(e.ppO2, e.pressureKPa - 3.7)) : e.ppO2, ppCO2I = pba ? 0.1 : e.ppCO2;
    // Note: COHb (%) uptake per ISO 13571 (3.317e-5 · ppm^1.036 · 25 L/min per minute); elimination half-life 320 min on air, 80 min on the PBA oxygen supply.
    if (!finiteN(pl.cohb)) pl.cohb = 0.5;
    const up = coI > 0 ? 3.317e-5 * Math.pow(coI, 1.036) * 25 : 0;
    pl.cohb = clamp(pl.cohb + (up * dt) / 60 - ((pl.cohb - 0.5) * Math.LN2 * dt) / ((pba ? 80 : 320) * 60), 0, 80);
    const rates = {};
    // Note: VAL-INTEGRATOR: consciousness is a fractional incapacitating dose (ISO 13571 form): hypoxia by the time of useful consciousness, CO2 above 5 % and convective heat by ISO 13571; it recovers within ~20 s of breathing normal air.
    const ebull = e.pressureKPa < 6.3, tuc = ebull ? 12 : tucOf(ppO2I), pctCO2 = ppCO2I / 1.013;
    // Note: VAL-INTEGRATOR (VAL-DECOMP request): convective exchange scales with gas density (h ∝ ρ^0.7), so thin hot or cold gas after a vent or fill transfers little heat.
    const rhoF = Math.min(2, Math.pow(Math.max(0, (e.pressureKPa * 1000 * 0.029) / (8.314 * Math.max(50, e.tempC + 273.15))) / 1.2, 0.7));
    const tCO2 = pctCO2 > 5 ? 60 * Math.exp(6.1623 - 0.5189 * pctCO2) : Infinity, tHeat = e.tempC > 45 && rhoF > 1e-3 ? (60 * 5e7 * Math.pow(e.tempC, -3.4)) / rhoF : Infinity;
    const fedRate = 1 / tuc + 1 / tCO2 + 1 / tHeat;
    if (!finiteN(pl.fed)) pl.fed = 0;
    pl.fed = fedRate > 1e-4 ? Math.min(3, pl.fed + fedRate * dt) : pl.fed * Math.exp(-dt / 20);
    const uncon = pl.fed >= 1;
    // Note: anoxic injury accrues only after loss of consciousness: ~110 s more in vacuum (ebullism; animal data survive ≤ 90 s), 5 min near anoxia, hours at 30 000 ft equivalent (Helios 522 occupants survived ~2 h).
    if (tuc < Infinity) rates[ebull ? 'decompression' : 'hypoxia'] = uncon ? 100 / (ebull ? 110 : 300 * Math.pow(tuc / 12, 1.3)) : 0;
    if (tCO2 < Infinity) rates['carbon dioxide'] = uncon ? 100 / (1.5 * tCO2) : 0;
    // Note: heat stroke: death at about 1.5 × the ISO 13571 incapacitation time t = 5e7 · T^-3.4 min (clothed).
    if (tHeat < Infinity) rates.heat = 100 / (1.5 * tHeat);
    pl.hz = { coPpm: hz.coPpm, nh3Ppm: hz.nh3Ppm, smoke: hz.smoke, radiantKW: hz.radiantKW, inhaledCoPpm: coI, inhaledNh3Ppm: nh3I, inhaledSmoke: smokeI, fed: pl.fed, unconscious: uncon, trauma: fin(pl.trauma, 0) };
    // Note: VAL-INTEGRATOR: hypothermia from the heat balance of a clothed person (1 clo + still air, 0.255 m²K/W over 1.8 m²) against 250 W with shivering; 100 points = a 13 K core drop (245 kJ/K), i.e. ~6 h at −20 °C.
    const coldW = (1.8 * (37 - e.tempC)) / (0.155 + 0.1 / Math.max(1e-3, rhoF)) - 250;
    if (coldW > 0) rates.cold = (100 * coldW) / (13 * 245e3);
    if (pl.cohb > 25) rates['carbon monoxide'] = ((pl.cohb - 25) / 10) ** 2 * 0.3;
    // Note: dense smoke (irritant gases and soot) incapacitates within minutes: ~4 min to death at 2 OD/m, ~30 min at 0.5 OD/m.
    if (smokeI > 0.1) rates.smoke = ((smokeI - 0.1) / 0.5) ** 1.2 * 0.08;
    if (nh3I > LIM.nh3Idlh) rates.ammonia = ((nh3I - LIM.nh3Idlh) / 1500) ** 1.2 * 0.3;
    // Note: VAL-INTEGRATOR: burns by the Eisenberg thermal dose (50 % lethal at t·q^4/3 = 2.37e7 (W/m²)^4/3·s) above the 2.5 kW/m² pain threshold.
    if (hz.radiantKW > 2.5) rates.burns = (100 * (Math.pow(hz.radiantKW * 1000, 4 / 3) - Math.pow(2500, 4 / 3))) / 2.37e7;
    let loss = 0, worst = null, wv = 0;
    for (const [k, v] of Object.entries(rates)) { loss += v; if (v > wv) { wv = v; worst = k; } }
    // Note: VAL-INTEGRATOR: trauma (blunt, cut, blast) heals over days (~10 points per day), not with the minute-scale physiological recovery.
    if (finiteN(pl.trauma) && pl.trauma > 0) pl.trauma = Math.max(0, pl.trauma - (10 / 86400) * dt);
    // Note: FIX-F3: the health ceiling follows the acute radiation syndrome timeline of the acute dose (never the lifetime dose) and the healing trauma.
    const ars = pl.ars && pl.ars.case ? arsState(pl) : null, cap = clamp((ars ? ars.cap : 100) - fin(pl.trauma, 0), 0, 100);
    if (ars && ars.cap < 100 && pl.health > cap - 0.5) { pl.lastHazard = 'radiation'; pl.lastHazardComp = pl.ars.cid || cid; }
    if (loss > 0) { pl.health -= loss * dt; pl.lastHazard = worst; pl.lastHazardComp = cid; }
    else pl.health = Math.min(cap, pl.health + 0.05 * dt);
    pl.health = Math.min(pl.health, cap);
    pl.effects = Object.keys(rates);
    if (ars && (ars.phase === 'prodromal' || ars.phase === 'manifest' || ars.phase === 'fatal')) pl.effects.push('radiation sickness');
    if (ars && ars.phase === 'fatal') { pl.health = 0; pl.lastHazard = 'radiation'; pl.lastHazardComp = pl.ars.cid || cid; }
    if (pl.cohb >= 60) { pl.health = 0; pl.lastHazard = 'carbon monoxide'; pl.lastHazardComp = cid; }
    if (pl.health <= 0) playerDie(cid);
    pl.okHealth = pl.health; pl.okDose = pl.dose;
  }
  const CAUSE = { hypoxia: 'hypoxia', decompression: 'decompression', 'carbon dioxide': 'carbon dioxide poisoning', heat: 'heat stroke', cold: 'hypothermia', 'carbon monoxide': 'carbon monoxide poisoning', smoke: 'smoke inhalation', ammonia: 'ammonia exposure', burns: 'burns', blunt: 'blunt trauma', cut: 'lacerations', blast: 'blast injuries', radiation: 'acute radiation syndrome' };
  // Note: death through modelled exposure or injury only (the normal path of every hazard).
  function playerDie(cid) {
    const pl = S.player;
    if (!pl.alive) return;
    pl.health = 0; pl.alive = false; pl.diedAt = ops.clock.t;
    const where = COMPS[CIDX[pl.lastHazardComp || cid]] ? COMPS[CIDX[pl.lastHazardComp || cid]].label : cid;
    const cause = (pl.injuryCause && pl.lastHazard === pl.injuryKind ? pl.injuryCause : CAUSE[pl.lastHazard] || 'acute radiation syndrome') + ' · ' + where;
    pl.cause = cause;
    ops.run.end('death', cause);
  }
  // Note: DMG-SIM physical injury (fragments, blunt impact, blast); only a modelled mechanism calls it.
  function injure(pts, cause, kind) {
    const pl = S.player, v = fin(+pts, 0);
    if (!pl.alive || ops.run.status !== 'active' || !(v > 0)) return { ok: false, health: pl.health };
    const k = ['blunt', 'cut', 'blast'].includes(kind) ? kind : 'blunt';
    const cid = playerComp();
    pl.health = Math.max(0, pl.health - v); pl.lastHazard = k; pl.lastHazardComp = cid; pl.injuryKind = k; pl.injuryCause = cause ? String(cause).slice(0, 120) : null;
    pl.trauma = Math.min(100, fin(pl.trauma, 0) + v); pl.lastInjuryT = ops.clock.t;
    pl.okHealth = pl.health;
    // Note: VAL-INTEGRATOR: the condition mask (91) flashes on this event; nothing emitted it before.
    if (H.events && H.events.emit) H.events.emit('ops-injury', { pts: v, kind: k, cause: pl.injuryCause, health: pl.health });
    if (pl.health <= 0) playerDie(cid);
    return { ok: true, health: pl.health };
  }
  // Note: VAL-INTEGRATOR: time of useful consciousness (s) breathing air at ambient ppO2 (kPa), FAA AC 61-107 / USAF table: 18 000 ft 20–30 min … 40 000 ft 15–20 s, floor 12 s; none at ≥ 14 kPa (10 000 ft).
  const TUC = [[14, Infinity], [12, 3600], [10.6, 1500], [9, 600], [7.9, 240], [6.9, 165], [6.3, 90], [5, 45], [3.9, 18], [3.4, 12]];
  function tucOf(p) {
    if (!(p < 14)) return Infinity;
    if (p <= 3.4) return 12;
    for (let i = 1; i < TUC.length; i++) if (p >= TUC[i][0]) { const [p0, t0] = TUC[i - 1], [p1, t1] = TUC[i]; const f = (p - p1) / (p0 - p1); return t0 === Infinity ? t1 / Math.max(1e-6, 1 - f) : Math.exp(Math.log(t1) + f * (Math.log(t0) - Math.log(t1))); }
    return 12;
  }
  function survivable(cid) { const e = exposureOf(cid); return e.ppO2 >= 12 && e.pressureKPa >= 30 && e.ppCO2 <= 3 && e.tempC > 0 && e.tempC < 50; }
  // Note: ship loss = every habitable compartment unsurvivable (finite, modelled values) for SHIP_LOSS_S of world time, or a dead ship for 12 h; model faults and the post-restore hold never count.
  const SHIP_LOSS_S = 120;
  function shipLossTick(dt) {
    if (ops.run.status !== 'active') return;
    const sh = S.ship;
    if (!finiteN(sh.unsurvFor)) sh.unsurvFor = 0;
    if (ops.clock.t < restoreHoldUntil) return;
    // Note: the rule integrates at most one check interval per call, so no clock jump can skip the sustain time.
    const d = finiteN(dt) ? Math.min(Math.max(dt, 0), 10.5) : 10;
    let any = false, fault = false;
    for (const c of COMPS) {
      if (/^atm\.lock\./.test(c.id)) continue;
      const e = exposureOf(c.id);
      if (!finiteExp(e)) { fault = true; continue; }
      if (survivable(c.id)) { any = true; break; }
    }
    if (any || fault) sh.unsurvFor = 0;
    else {
      sh.unsurvFor += d;
      if (sh.unsurvFor >= SHIP_LOSS_S) { sh.lost = 'no survivable atmosphere remains aboard'; ops.run.end('ship-loss', sh.lost); return; }
    }
    if (finiteN(sh.deadFor) && sh.deadFor > 12 * 3600) { sh.lost = 'dead ship: no generation or stored energy for 12 h'; ops.run.end('ship-loss', sh.lost); }
  }

  // ================================================================ HAZ-SIM: fire, trace contaminants, ammonia lines, oxygen leaks, masks and stations
  // Note: zone fuel classes (assumptions, fire-load densities of comparable terrestrial occupancies): kg combustible per m2 floor, t-squared growth alpha (kW/s2), full-involvement HRR per m2 floor (kW/m2).
  const FUEL = {
    machine: { kgm2: 15, alpha: 0.012, qpa: 15 }, electrical: { kgm2: 25, alpha: 0.012, qpa: 20 }, data: { kgm2: 35, alpha: 0.012, qpa: 25 },
    office: { kgm2: 25, alpha: 0.012, qpa: 20 }, galley: { kgm2: 30, alpha: 0.047, qpa: 25 }, pipe: { kgm2: 1, alpha: 0.003, qpa: 5 },
  };
  // Note: open volumes burn locally: fuel cluster (kg) and HRR cap (kW) around the origin; the garden scales with biomass dryness.
  const OPEN_FUEL = { ring: [1500, 3000, 0.012], lobby: [800, 2000, 0.012], spoke: [300, 500, 0.012], home_core: [3000, 4000, 0.012], garden: [60000, 30000, 0.047], spindle: [300, 500, 0.012] };
  // Note: heat release per unit burning area (kW/m2) for flame geometry only: cables 250 thermoplastic / 150 thermoset (NUREG/CR-7010 FLASH-CAT), cooking oil 500 (300–600 measured); 250 is assumed for classes without data.
  const HRRPUA = { machine: 250, electrical: 250, data: 250, office: 250, galley: 500, pipe: 150, open: 250 };
  const hrrpuaOf = (f) => { const z = ZBY[f.compartment]; return HRRPUA[z ? z.fuel : 'open'] || 250; };
  const DHC = 20000, DHC_SM = 10000; // Note: effective heat of combustion (kJ/kg) flaming / smouldering; O2 consumption 13 100 kJ/kg (Huggett).
  const NEAR_V = 2e5; // Note: compartments larger than this are not well mixed at fire scale: a plume near field is added around the fire.
  // Note: random arcing-fault rates (per year) of a zone's wiring and equipment while energised (split over its parts in faultInventory); zero during the first 6 h of a run.
  const FAULT_RATE = { mh1: 0.025, mh2: 0.025, pwr: 0.03, switch: 0.04, eclss: 0.02, ops: 0.015, fab: 0.025, galley: 0.04, datahall_a: 0.015, datahall_d: 0.015, pipeway_a: 0.002, pipeway_c: 0.002, pipeway_d: 0.002 };
  const OPEN_RATE = { ring: 0.015, lobby: 0.005, spoke: 0.002, garden: 0.03, home_core: 0.015, spindle: 0.002 };
  const YEAR = 365.25 * 86400;
  // Note: exposure limits (NASA SMAC 1 h / 24 h and NIOSH IDLH, used as assumptions): CO 55 / 20 ppm, IDLH 1200 ppm; NH3 30 / 20 ppm, IDLH 300 ppm.
  const LIM = { co1h: 55, co24h: 20, coIdlh: 1200, nh31h: 30, nh324h: 20, nh3Idlh: 300 };
  const MASK_S = { pba: 900, ffr: 5400 };
  const zoneKey = (cid) => String(cid).replace(/^atm\./, '').replace(/\./g, '_');
  const KEY_CID = {};
  const openKind = (cid) => (/^atm\.ring\./.test(cid) ? 'ring' : /^atm\.lobby_/.test(cid) ? 'lobby' : /^atm\.spoke_/.test(cid) ? 'spoke' : cid === 'atm.garden' ? 'garden' : cid === 'atm.home_core' ? 'home_core' : cid === 'atm.spindle' ? 'spindle' : null);
  const fireComp = (cid) => CIDX[cid] !== undefined && !/^atm\.lock\./.test(cid);
  // Note: child random stream for hazards, seeded once from the core generator's state without advancing it (other owners' seeded sequences stay as they were); saved with the plant state.
  function hzRng() {
    const F = S.fire;
    if (!Number.isFinite(F.rng)) F.rng = ((ops.rng.state() ^ 0x5bd1e995) >>> 0) || 1;
    F.rng = (F.rng + 0x6d2b79f5) >>> 0;
    let t = F.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  // Note: gas-phase state of a compartment used by the fire and hazard models.
  function airOf(cid) {
    const c = comp(cid);
    const nT = c.n[0] + c.n[1] + c.n[2] + c.n[3] + c.x[0] + c.x[2];
    const P = cP(c);
    return { c, P, X: nT > 0 ? c.n[1] / nT : 0, ppO2: pp(c, 1), nT, coPpm: nT > 0 ? (1e6 * c.x[0]) / nT : 0, nh3Ppm: nT > 0 ? (1e6 * c.x[2]) / nT : 0, soot: c.x[1] / COMPS[CIDX[cid]].V, T: c.T };
  }
  // Note: smoke optical density per metre from soot mass concentration (specific extinction 8700 m2/kg; OD = k / ln 10).
  const odOf = (sootKgM3) => (8700 * Math.max(0, sootKgM3)) / Math.LN10;
  const fIgn = (X, P) => sat((X - 0.16) / 0.05) * (X / 0.21) ** 2 * sat((P - 15) / 35);
  const fGrow = (X) => (Math.max(0, X) / 0.21) ** 3;
  const fFlame = (X, ppO2) => sat((X - 0.13) / 0.04) * sat((ppO2 - 6) / 6);
  const fSmoulder = (X, ppO2) => sat((X - 0.1) / 0.03) * sat((ppO2 - 3) / 4);
  const dist = (a, b) => (a && b ? Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) : Infinity);
  // Note: garden biomass dryness 0.15..1 from root-zone moisture: living, watered vegetation resists ignition and burns slowly.
  function gardenDryness() { const m = S.water.soil / SOIL_CAP; return 0.15 + 0.85 * sat((0.4 - m) / 0.25); }
  // Note: oxygen enrichment near an active O2 leak (dilution by ~20 m3/s local mixing, growing with distance); zero in well-mixed zones.
  function o2Local(cid, pos) {
    let dX = 0;
    for (const L of Object.values(S.fire.o2leak)) {
      if (L.comp !== cid || !(L.kgps > 0) || !L.flowing) continue;
      if (COMPS[CIDX[cid]].V <= NEAR_V) continue;
      const d = pos && L.pos ? dist(pos, L.pos) : 0;
      dX += L.kgps / (1.0 * 20 * (1 + (d / 5) ** 2));
    }
    return Math.min(0.6, dX);
  }
  function risk(cid, pos) {
    if (!fireComp(cid)) return null;
    const a = airOf(cid), dX = o2Local(cid, pos);
    const X = Math.min(1, a.X + dX);
    const dry = cid === 'atm.garden' ? gardenDryness() : 1;
    return { compartment: cid, pressureKPa: a.P, o2Pct: 100 * a.X, localO2Pct: 100 * X, ppO2: a.ppO2, ignition: fIgn(X, a.P) * dry, growth: fGrow(X) * (cid === 'atm.garden' ? dry * dry : 1), flame: fFlame(X, a.ppO2 + dX * a.P), dryness: dry, enriched: dX > 0.001 };
  }
  // Note: fire zone of an equipment item from its registered location (room/area text), for fire consequences and ignition sources.
  let equipZone = null;
  const ZONE_MATCH = [[/Machine Hall 1/, 'atm.room.mh1'], [/Machine Hall 2/, 'atm.room.mh2'], [/Switchgear/, 'atm.room.switch'], [/Power Conditioning/, 'atm.room.pwr'], [/ECLSS-A/, 'atm.room.eclss'], [/Data Hall A/, 'atm.room.datahall_a'], [/Data Hall D/, 'atm.room.datahall_d'], [/Operations Centre/, 'atm.room.ops'], [/Galley/, 'atm.room.galley'], [/Fabrication Hall/, 'atm.room.fab'], [/pipeway A/i, 'atm.pipeway.a'], [/pipeway C/i, 'atm.pipeway.c'], [/pipeway D/i, 'atm.pipeway.d'], [/Home Core/, 'atm.home_core']];
  function zoneOfEquip(id) {
    const e = ops.equip.get(id);
    if (!e) return null;
    if (e.fireZone) return e.fireZone;
    const L = e.location || {};
    const txt = [L.room, L.area, /^habitat\./.test(id) ? e.label : ''].filter(Boolean).join(' · ');
    if (L.exposure && L.exposure.length && !L.room) return null;
    for (const [re, cid] of ZONE_MATCH) if (re.test(txt)) return cid;
    return null;
  }
  function equipByZone() {
    if (equipZone && equipZone.n === ops.equip.list().length) return equipZone.m;
    const m = {};
    for (const e of ops.equip.list()) { if (e.kind === 'robot' || /^fire\.det\./.test(e.id)) continue; const z = zoneOfEquip(e.id); if (z) (m[z] = m[z] || []).push(e.id); }
    equipZone = { n: ops.equip.list().length, m };
    return m;
  }
  // Note: position of a new fire: the source equipment's zone at a deterministic spot (hash of the source), open volumes near their ignition point.
  function firePos(cid, source, pos) {
    if (pos) return pos.slice(0, 3);
    const z = ZBY[cid];
    let h = 0;
    for (const ch of String(source || cid)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const u = (h % 997) / 997, v = ((h >>> 10) % 991) / 991;
    // Note: a zone fire starts on the floor at a piece of equipment in the zone's main room (a seat), never inside a wall or a machine casing.
    if (z && z.seats && z.seats.length) return z.seats[h % z.seats.length].slice();
    if (z && z.rect) { const r = z.rect; const fl = z.kind === 'level' ? FR_M : C.R_FLOOR; return posAtS(r.s0 + 2 + u * (r.s1 - r.s0 - 4), r.y0 + 1.5 + v * (r.y1 - r.y0 - 3), fl); }
    const k = openKind(cid);
    const c = COMPS[CIDX[cid]];
    if (k === 'ring' || k === 'lobby') { const g = /^atm\.ring\.s(\d)$/.exec(cid); const i = g ? 2 * (+g[1] - 1) : 2 * ((L6.indexOf(cid.slice(-1)) + 5) % 6) + 1; const s0 = (4 + 8 * i) * CL_M; return posAtS(s0 + (0.1 + 0.8 * u) * 8 * CL_M, (v - 0.5) * 30, C.R_FLOOR); }
    if (k === 'garden') { const th = C.SPOKE_THETA[h % 6] + (u - 0.5) * 0.3; return [C.GARDEN_RHO0 * Math.cos(th), (v - 0.5) * 120, C.GARDEN_RHO0 * Math.sin(th)]; }
    if (k === 'home_core') { const s = C.HOME_CORE.portal.chunk * CL_M + (u - 0.5) * 60; return posAtS(s, (v - 0.5) * 20, FR_M); }
    if (k === 'spoke' && c) { const th = C.SPOKE_THETA[L6.indexOf(cid.slice(-1))]; const r = 500 + u * 1000; return [r * Math.cos(th), 0, r * Math.sin(th)]; }
    return null;
  }
  function zoneFuelLeft(cid) { return fin(S.fire.fuel[cid], 0); }
  function initFuel(cid) {
    if (S.fire.fuel[cid] !== undefined) return;
    const z = ZBY[cid];
    if (z) { S.fire.fuel[cid] = FUEL[z.fuel].kgm2 * z.area; return; }
  }
  // Note: starts a fire (or reports the existing one); o = {cause, source, stage 'flame'|'smoulder', q0 kW, pos, o2fed}. Refused where nothing can burn (vacuum, no oxygen).
  function ignite(cid, o) {
    o = o || {};
    if (!fireComp(cid)) return null;
    const ex = S.fire.list.find((f) => f.compartment === cid && f.stage !== 'out');
    if (ex) return ex;
    const a = airOf(cid);
    const stage = o.stage === 'smoulder' ? 'smoulder' : 'flame';
    if ((stage === 'flame' ? fFlame(a.X, a.ppO2) : fSmoulder(a.X, a.ppO2)) <= 0 && !o.o2fed) { S.fire.faults.push({ t: ops.clock.t, compartment: cid, source: o.source || null, cause: o.cause || null, ignited: false, why: 'insufficient oxygen' }); trimFaults(); return null; }
    const z = ZBY[cid], k = openKind(cid), of = k ? OPEN_FUEL[k] : null;
    initFuel(cid);
    const dry = cid === 'atm.garden' ? gardenDryness() : 1;
    const f = {
      id: 'FIRE-' + String(++S.fire.seq).padStart(3, '0'), compartment: cid, zone: zoneKey(cid), pos: firePos(cid, o.source, o.pos), source: o.source || (cid === 'atm.garden' ? 'garden-biomass' : 'unknown'), cause: o.cause || 'unknown',
      stage, intensity: 0, heatKW: fin(o.q0, stage === 'flame' ? 5 : 2), t0: ops.clock.t, suppression: 'none', burnedKg: 0,
      fuel: z ? null : of ? of[0] * (k === 'garden' ? dry : 1) : 300, qmaxKW: z ? FUEL[z.fuel].qpa * z.area : of ? of[1] * (k === 'garden' ? dry : 1) : 500, alpha: z ? FUEL[z.fuel].alpha : of ? of[2] : 0.012,
      o2fed: o.o2fed || null, near: { co: 0, soot: 0, qc: 0 }, tOut: null, lastStage: stage,
    };
    if (o.extraFuel) { if (z) S.fire.fuel[cid] += o.extraFuel; else f.fuel += o.extraFuel; }
    if (o.qmax) f.qmaxKW = Math.max(f.qmaxKW, o.qmax);
    S.fire.list.push(f);
    S.fire.faults.push({ t: ops.clock.t, compartment: cid, source: f.source, cause: f.cause, ignited: true, fire: f.id }); trimFaults();
    H.events.emit('ops-fire', { id: f.id, stage: f.stage, compartment: cid });
    return f;
  }
  function trimFaults() { if (S.fire.faults.length > 60) S.fire.faults.splice(0, S.fire.faults.length - 60); }
  // Note: compartment where an electrical fault happens: explicit location, the faulting source or conductor (exterior = vacuum), never the breaker that only sees the fault current.
  const TRAY_ZONE = {};
  function placeOfEntity(eid) {
    if (!eid) return undefined;
    if (TRAY_ZONE[eid]) return TRAY_ZONE[eid];
    const e = ops.equip.get(eid) || (ops.entity.get(eid) || {}).obj;
    if (!e) return undefined;
    const L = e.location || {};
    const ex = (L.exposure && L.exposure.length ? L.exposure : null) || (typeof e.exposure === 'string' ? [e.exposure] : e.exposure && e.exposure.zone ? [e.exposure.zone] : null);
    if (/exterior/i.test(L.area || '') || (ex && ex.length && !L.room && !L.area)) return 'vacuum';
    const z = ops.equip.get(eid) ? zoneOfEquip(eid) : null;
    return z || undefined;
  }
  function faultPlace(id, info) {
    info = info || {};
    if (info.compartment && CIDX[info.compartment] !== undefined) return info.compartment;
    const src = placeOfEntity(info.source);
    if (src !== undefined) return src;
    if (/^power\.cable\./.test(id)) { const p = placeOfEntity(id); return p === undefined ? null : p; }
    if (/^power\.(cb|circuit)\./.test(id)) {
      // Note: a breaker trips on current from a fault somewhere on its circuit: the conductor's place decides (hull feeders run outside).
      const cid = /^power\.circuit\./.test(id) ? id : circuitOfBreaker(id);
      const cabs = Object.keys(CABLE_CIRCUIT).filter((k) => CABLE_CIRCUIT[k] === cid && !TRAY_ZONE[k]);
      if (cabs.length) return placeOfEntity(cabs[0]) || null;
      return null;
    }
    const own = placeOfEntity(id);
    return own === undefined ? null : own;
  }
  // Note: an electrical fault can ignite insulation where there is air: probability 1 - exp(-E/E0 · oxygen factor) · 0.8 (E0 = 0.5 MJ arc energy, assumption).
  function electricalIgnition(id, info) {
    info = info || {};
    const where = faultPlace(id, info);
    const rec = { t: ops.clock.t, device: id, source: info.source || null, kind: info.kind || 'short', compartment: where, ignited: false };
    if (info.supply) rec.supply = info.supply; // Note: FIX-F7: supply and protection of a random arcing fault.
    if (!where || where === 'vacuum') { rec.why = where === 'vacuum' ? 'fault in vacuum (exterior): nothing can burn' : 'fault location not in a modelled compartment'; S.fire.faults.push(rec); trimFaults(); return null; }
    const a = airOf(where);
    const E = fin(info.energyJ, info.kind === 'arcing' ? 2e6 : 3e5);
    const r = risk(where, info.pos || null);
    const p = (1 - Math.exp(-(E / 5e5) * r.ignition)) * 0.8;
    const u = hzRng();
    rec.p = +p.toFixed(3); rec.pressureKPa = +a.P.toFixed(1);
    if (u >= p) { rec.why = 'no sustained ignition'; S.fire.faults.push(rec); trimFaults(); return null; }
    const pos = info.pos || null;
    let o2fed = null;
    for (const [lid, L] of Object.entries(S.fire.o2leak)) if (L.flowing && L.comp === where && (ZBY[where] || (pos && L.pos && dist(pos, L.pos) < 10))) o2fed = lid;
    const f = ignite(where, { cause: 'electrical ' + (info.kind || 'short') + ' at ' + id, source: info.source && ops.equip.get(info.source) && zoneOfEquip(info.source) === where ? info.source : id, stage: info.kind === 'overheat' ? 'smoulder' : 'flame', q0: info.kind === 'arcing' ? 8 : 5, pos, o2fed });
    const last = S.fire.faults[S.fire.faults.length - 1];
    if (f && info.supply && last && last.fire === f.id) last.supply = info.supply;
    return f;
  }
  // Note: random arcing faults (Poisson, rates in FAULT_RATE/OPEN_RATE); the first arrival is drawn at the first check after 6 h, never on a fixed cadence.
  // Note: FIX-F7: fault inventory: a zone's rate is split over its electrical parts (40 % cable trays, 60 % supplied equipment and switchgear), an open volume's over the distribution circuits running through it.
  function openCircuits(cid, k) {
    const cc = (b, ...ns) => ns.map((n) => circuitId(b, n));
    if (k === 'ring') { const b = 's' + cid.slice(-1); return cc(b, 'lighting', 'boundaries', 'aux').concat(b === 's1' ? cc(b, 'habitat') : []); }
    if (k === 'lobby') { const b = 's' + (L6.indexOf(cid.slice(-1)) + 1); return cc('spokes', 'lighting').concat(cc(b, 'aux', 'boundaries')); }
    if (k === 'spoke') return cc('spokes', 'lighting', 'aux');
    if (k === 'garden') return cc('garden', 'lighting', 'garden', 'water', 'aux', 'boundaries');
    if (k === 'home_core') return cc('s1', 'aux', 'eclss', 'lighting');
    if (k === 'spindle') return cc('s4', 'propulsion').concat(cc('s1', 'flight'), cc('s2', 'science'));
    return [];
  }
  let faultInv = null;
  function faultInventory() {
    const n = ops.equip.list().length;
    if (faultInv && faultInv.n === n && faultInv.nl === LOADS.size && faultInv.S === S) return faultInv;
    const items = [], byZone = equipByZone();
    for (const c of COMPS) {
      if (!fireComp(c.id)) continue;
      if (c.room) {
        const r = FAULT_RATE[c.zkey] || 0;
        if (!(r > 0)) continue;
        const tray = 'power.cable.' + c.zkey + '.tray', hasTray = TRAY_ZONE[tray] === c.id;
        const eq = (byZone[c.id] || []).filter((id) => S.loads[id] || /^power\.cb\./.test(id));
        const rt = hasTray ? (eq.length ? 0.4 * r : r) : 0;
        if (hasTray) items.push({ id: tray, comp: c.id, kind: 'tray', rate: rt });
        for (const id of eq) items.push({ id, comp: c.id, kind: S.loads[id] ? 'load' : 'breaker', rate: (r - rt) / eq.length });
      } else {
        const k = openKind(c.id), r = OPEN_RATE[k] || 0;
        const cs = r > 0 ? openCircuits(c.id, k).filter((x) => S.circuits[x]) : [];
        for (const x of cs) items.push({ id: x, comp: c.id, kind: 'wiring', rate: r / cs.length });
      }
    }
    let tot = 0;
    for (const it of items) tot += it.rate;
    faultInv = { n, nl: LOADS.size, S, items, tot };
    return faultInv;
  }
  // Note: a part can fault only while energised: a load while supplied, a tray or circuit while its feeder is live, a breaker while closed on a live bus.
  function faultLive(it) {
    if (it.kind === 'load') return !!(S.loads[it.id] && S.loads[it.id].powered);
    if (it.kind === 'breaker') { const m = /^power\.cb\.([a-z0-9]+)\.(.+)$/.exec(it.id); return !!m && brk(it.id).state === 'closed' && (m[2] === 'main' ? !!S.power.mainOn : busEnergised(m[1])); }
    return circuitLive(it.kind === 'tray' ? CABLE_CIRCUIT[it.id] : it.id);
  }
  // Note: arc from the supply (assumptions): bolted current limited by the converters online (1.5 pu) and the feeder path (4 % impedance at its rating); arc current 0.9 x bolted (medium voltage); arc voltage 40 V + 1.2 kV/m per phase, three phases; cleared by the feeder trip unit (instantaneous above 10 x rating in 80 ms, else its I2t curve); burn-back extinction by 2 s.
  function arcSupply(it, gapM) {
    const cid = it.kind === 'load' ? S.loads[it.id].circuit : it.kind === 'tray' ? CABLE_CIRCUIT[it.id] : it.kind === 'wiring' ? it.id : circuitOfBreaker(it.id);
    const cb = it.kind === 'breaker' ? it.id : feederOf(cid);
    const fc = S.gen['power.fuel_cell'];
    let srcKW = fin(S.power.pvKW, 0) + (fc ? fc.run * FC_KW * fc.cond : 0);
    for (const sid of ['power.store_a', 'power.store_b']) { const s = S.stores[sid]; if (s.cond > 0 && s.kWh > 0) srcKW += STORE_DIS * s.cond; }
    const amps = (kW) => (kW * 1000) / (Math.sqrt(3) * V_NOM);
    const Ir = amps(breakerRating(cb)), Ibf = Math.min(1.5 * amps(srcKW), Ir / 0.04), Iarc = 0.9 * Ibf;
    const Varc = 40 + 1200 * gapM, Parc = 3 * Varc * Iarc, m = Iarc / Ir;
    const tTrip = m >= 10 ? 0.08 : m > 1.05 ? 20 / (m * m - 1) + 0.06 : Infinity;
    const tClear = Math.min(2, tTrip);
    return { energised: true, component: it.id, kind: it.kind, cb, V: V_NOM, Ibf, Iarc, Varc, gapM, Parc, tClear, trip: tTrip <= 2, E: Parc * tClear };
  }
  function randomFaults() {
    const F = S.fire, t = ops.clock.t;
    // Note: the 6 h quiet period counts from the clock boot (world t = -H.C.RUN_EPOCH_SHIFT_S, E-005), the same ship-clock gate as before the epoch moved.
    if (t < 6 * 3600 - H.C.RUN_EPOCH_SHIFT_S) return;
    const inv = faultInventory(), tot = inv.tot;
    if (!(tot > 0)) return;
    if (!Number.isFinite(F.nextFault)) { F.nextFault = t + (-Math.log(1 - hzRng()) * YEAR) / tot; return; }
    if (t < F.nextFault) return;
    let u = hzRng() * tot, it = inv.items[inv.items.length - 1];
    for (const x of inv.items) { if (u < x.rate) { it = x; break; } u -= x.rate; }
    F.nextFault = t + (-Math.log(1 - hzRng()) * YEAR) / tot;
    // Note: thinning of the Poisson process: a candidate on a de-energised part is no fault (its rate applies only while powered).
    if (!faultLive(it)) return;
    const sup = arcSupply(it, 0.02 + 0.18 * hzRng() ** 2);
    const info = { kind: 'arcing', compartment: it.comp, source: it.id, energyJ: sup.E, pos: firePos(it.comp, it.id + ':' + F.seq, null), supply: sup };
    if (sup.trip) powerFault(it.id, info); else electricalIgnition(it.id, info);
  }
  // Note: equipment above 150 degC (internal hot spots decompose insulation) can start smouldering: hazard rate (T-150)/100 per 10 min.
  function overheatIgnition(dt) {
    for (const [id, T] of THERM) {
      const d = S.thermalDev[id];
      if (!d || d.T <= 150) continue;
      const z = zoneOfEquip(id);
      if (!z || S.fire.list.some((f) => f.compartment === z && f.stage !== 'out')) continue;
      if (hzRng() < (dt / 600) * ((d.T - 150) / 100)) ignite(z, { cause: 'overheated equipment ' + id + ' (' + Math.round(d.T) + ' degC)', source: id, stage: 'smoulder', q0: 3 });
    }
  }
  // Note: battery strings (about 30 t of cells each, C = 30 MJ/K): 3 % conversion loss, cooled by loop A and the room; exothermic decomposition above 80 degC, venting and ignition at 150 degC.
  function batteryTick(dt) {
    const L = S.thermal.a, flowN = sat(L.flow / (LOOPS.a.mdot / 1.04) / 0.5) * S.hx.a.cond;
    const room = comp('atm.room.switch');
    for (const sid of ['power.store_a', 'power.store_b']) {
      const st = S.stores[sid];
      if (!Number.isFinite(st.T)) st.T = 22;
      if (st.cond <= 0) { st.T += ((room.T - K0 - st.T) * dt) / 20000; continue; }
      const self = st.T > 80 ? (st.T - 80) * 3 * st.cond : 0;
      const q = 0.03 * Math.abs(st.kw) + self - 30 * flowN * (st.T - L.Ts) - 1.5 * (st.T - (room.T - K0));
      st.T += (q * dt) / 3e4;
      if (st.T > 60) raiseOnce('battemp:' + sid, 'E-PWR-0108', sid, Math.round(st.T) + ' degC'); else if (st.T < 50) clearLatch('battemp:' + sid);
      if (st.T > 150 && !S.fire.list.some((f) => f.compartment === 'atm.room.switch' && f.stage !== 'out')) {
        // Note: thermal runaway: the string vents (CO, electrolyte smoke) and burns; its stored energy is lost with the cells.
        const f = ignite('atm.room.switch', { cause: 'battery thermal runaway ' + sid, source: sid, stage: 'flame', q0: 80, extraFuel: 3000 * st.cond, qmax: 5000 });
        if (f) { st.cond = Math.max(0, st.cond - 0.5); st.kWh *= 0.5; }
      }
    }
  }
  // Note: oxygen leaks (LOX store breach, garden riser rupture) add real O2 to their compartment from the store; closing the riser valve stops the riser leak.
  function o2LeakTick(dt) {
    const st = S.stores2['lss.o2_store'];
    for (const [id, L] of Object.entries(S.fire.o2leak)) {
      L.flowing = false;
      if (!(L.kgps > 0)) continue;
      if (id === 'lss.o2_riser_garden' && S.gasline[id].valve === 'closed') continue;
      const kg = Math.min(L.kgps * dt, st.kg);
      if (kg <= 0) continue;
      st.kg -= kg; L.lostKg = (L.lostKg || 0) + kg; L.flowing = true;
      comp(L.comp).n[1] += kg / MW[1];
    }
  }
  // ---------------------------------------------------------------- fire dynamics (1 s)
  // Note: oxygen starvation while the zone is open to space (or far below cabin pressure) is credited to venting.
  const starveCause = (cid, P) => ((VAC_OF[cid] && vacArea(cid) > 0) || P < 50 ? 'vent' : 'starved');
  function mistLevel(cid) { const z = ZBY[cid]; if (!z || !z.mist) return 0; const m = S.fire.mist[z.key]; return m && m.flowing ? 1 : 0; }
  function fireTick(dt) {
    const F = S.fire;
    for (const f of F.list) {
      if (f.stage === 'out') continue;
      const cid = f.compartment, a = airOf(cid), c = a.c, z = ZBY[cid];
      // Note: surfaces wetted by an extinguisher burst act like mist on this fire for a while.
      const mist = Math.max(mistLevel(cid), fin(f.wetUntil, 0) > ops.clock.t ? 0.6 : 0);
      let X = a.X, ppO2 = a.ppO2;
      // Note: SMOKE-LAYER: the flame breathes the gas around its base (the lower layer while the interface is above it).
      const feed = c.lay && z ? layerAir(cid, 0.3) : null;
      if (feed) { X = feed.X; ppO2 = feed.ppO2; }
      const Xf = X, Tf = feed ? feed.T : a.T;
      // Note: a fire at an oxygen leak burns on the leaking oxygen (Mir 1997): the supply, not the room air, limits it until the leak stops.
      const fed = f.o2fed && S.fire.o2leak[f.o2fed] && S.fire.o2leak[f.o2fed].flowing;
      if (fed) { X = Math.max(X, 0.6); ppO2 = Math.max(ppO2, 30); }
      const fuelLeft = z ? zoneFuelLeft(cid) : fin(f.fuel, 0);
      let Q = Math.max(0, f.heatKW);
      const was = f.stage;
      if (f.stage === 'smoulder') {
        const fs = fSmoulder(X, ppO2);
        const target = 3 * fs * sat(fuelLeft / 5);
        Q += (target - Q) * (1 - Math.exp(-dt / 120));
        Q -= Q * 0.02 * mist * dt;
        // Note: smouldering transitions to flaming at a rate rising with oxygen (mean ~10 min at 21 %).
        if (fs > 0 && hzRng() < (dt / 600) * fIgn(X, a.P) * (1 - mist)) { f.stage = 'flame'; Q = Math.max(Q, 10); }
        // Note: a smoulder without heat feedback (cool gas) in vitiated air loses more heat than it makes and dies out (mean ~20 min at 16 % O2 and room temperature).
        else if (hzRng() < (dt / 1200) * sat((0.19 - X) / 0.03) * sat((90 - (Tf - K0)) / 60)) { Q = 0; if (f.suppression === 'none') f.suppression = starveCause(cid, a.P); }
        if (fs <= 0 || Q < 0.2 || fuelLeft <= 0) { f.stage = 'out'; f.suppression = f.suppression !== 'none' && !(f.suppression === 'starved' && starveCause(cid, a.P) === 'vent') ? f.suppression : fs <= 0 ? starveCause(cid, a.P) : mist ? 'mist' : starveCause(cid, a.P); }
      } else {
        const fl = fFlame(X, ppO2);
        const alpha = f.alpha * fGrow(X) * (cid === 'atm.garden' ? gardenDryness() ** 2 : 1);
        const fuelF = sat(fuelLeft / Math.max(1, (Q * 120) / DHC));
        let dQ = 2 * Math.sqrt(alpha * Math.max(Q, 1)) * dt * fl * (1 - mist) * fuelF * sat(1 - Q / f.qmaxKW);
        // Note: water mist knocks a fire down faster the larger it is (gas-phase cooling scales with the heat release); wetted fuel surfaces then cool the small shielded remainder (time constant ~4 min).
        dQ -= Q * (0.03 * (0.3 + 0.7 * sat(Q / 100)) + 0.004) * mist * dt;
        dQ -= (Q * (1 - fl) * dt) / 8;
        if (fuelF < 0.2) dQ -= (Q * dt) / 20;
        Q = Math.max(0, Q + dQ);
        if (mist && Q < f.heatKW && f.suppression === 'none') f.suppression = 'mist';
        // Note: in vitiated air a small flame cannot hold (limiting oxygen ~15 %): it falls back to smouldering.
        if (fl < 0.8 && Q < 20 && fSmoulder(X, ppO2) > 0 && fuelLeft > 1 && !mist) { f.stage = 'smoulder'; if (f.suppression === 'none') f.suppression = starveCause(cid, a.P); }
        else if (Q < 0.5) { f.stage = 'out'; if (f.suppression === 'none' || (f.suppression === 'mist' && !mist)) f.suppression = fl < 0.5 ? starveCause(cid, a.P) : mist ? 'mist' : fuelLeft < 1 ? 'starved' : f.suppression; }
        else if (mist && dQ < 0) f.stage = 'suppressed';
        else if (f.stage === 'suppressed' && !mist) f.stage = 'flame';
      }
      if (f.stage !== 'out' && starveCause(cid, a.P) === 'vent' && fFlame(X, ppO2) < 0.5 && (f.suppression === 'none' || f.suppression === 'starved')) f.suppression = 'vent';
      // Note: combustion products per kg of fuel; under-ventilated burning (O2 below 18 %) yields more CO and soot (assumed yields for cables and plastics).
      const flaming = f.stage === 'flame' || f.stage === 'suppressed';
      const m = (Q * dt) / (flaming ? DHC : DHC_SM);
      const take = Math.min(m, z ? zoneFuelLeft(cid) : fin(f.fuel, 0));
      if (z) F.fuel[cid] = Math.max(0, zoneFuelLeft(cid) - take); else f.fuel = Math.max(0, f.fuel - take);
      const u = sat((0.18 - Xf) / 0.05);
      const yCO = flaming ? 0.03 + 0.17 * u : 0.15, ySoot = flaming ? 0.08 + 0.07 * u : 0.12, yCO2 = flaming ? 1.6 - 0.8 * u : 0.9, yH2O = flaming ? 0.7 : 0.5;
      const o2kg = fed ? 0 : Math.min((Q * dt) / 13100, c.n[1] * MW[1]);
      // Note: SMOKE-LAYER: in a fire-zone room the plume carries products and convective heat into the upper layer; radiation heats the linings (layerFire / layerTick).
      if (z) layerFire(c, z, f, Q, dt, { o2: o2kg / MW[1], co2: (take * yCO2) / MW[2], h2o: (take * yH2O) / MW[3], co: (take * yCO) / MWCO, soot: take * ySoot });
      else {
        c.n[1] -= o2kg / MW[1];
        c.n[2] += (take * yCO2) / MW[2];
        c.n[3] += (take * yH2O) / MW[3];
        c.x[0] += (take * yCO) / MWCO;
        c.x[1] += take * ySoot;
      }
      f.burnedKg += take;
      // Note: 70 % of the heat release is convective into the gas of an open volume (effective capacity 1.5× air); radiation heats surfaces and nearby items.
      const V = COMPS[CIDX[cid]].V;
      if (!z) c.T += (0.7 * Q * 1000 * dt) / (1.5 * 1.2 * V * 1005);
      f.sootKgS = (take * ySoot) / dt;
      f.near = V > NEAR_V ? { co: (take * yCO) / MWCO / dt, soot: (take * ySoot) / dt, qc: 0.7 * Q } : { co: 0, soot: 0, qc: 0 };
      f.heatKW = Q;
      f.intensity = f.stage === 'out' ? 0 : sat(Math.sqrt(Q / 3000));
      if (f.stage !== was) { f.lastStage = f.stage; if (f.stage === 'out') f.tOut = ops.clock.t; H.events.emit('ops-fire', { id: f.id, stage: f.stage, compartment: cid }); }
    }
    // Note: extinguished fires stay listed for an hour of history.
    if (F.list.length && ops.clock.tick % 240 === 0) F.list = F.list.filter((f) => f.stage !== 'out' || ops.clock.t - (f.tOut || 0) < 3600);
  }
  // Note: plume near field of the strongest fire in an open volume at distance d (Heskestad entrainment at 10 m, diluting with distance).
  function nearField(cid, pos, dDefault) {
    let co = 0, soot = 0;
    for (const f of S.fire.list) {
      if (f.compartment !== cid || f.stage === 'out' || !(f.near.qc > 0)) continue;
      const d = pos && f.pos ? dist(pos, f.pos) : dDefault;
      const mEnt = 0.071 * Math.cbrt(f.near.qc) * Math.pow(10, 5 / 3);
      const Qent = Math.max(1, mEnt / 1.1);
      const dil = 1 + (d / 10) ** 2;
      co += f.near.co / Qent / dil; soot += f.near.soot / Qent / dil;
    }
    // Note: returns added CO (mol/m3) and soot (kg/m3).
    return { co, soot };
  }
  // ---------------------------------------------------------------- SMOKE-LAYER: two-zone fire model of the fire-zone rooms (CFAST / Zukoski style, 1 s)
  // Note: while a room has a fire or a hot layer, S.comp[cid].lay = {Tu, u[7], w, zi}: u is the upper layer's share of each inventory (N2, O2, CO2, H2O, CO, soot, NH3); totals, pressure and the mole-weighted mean T stay in c.n/c.x/c.T, the lower layer is the rest.
  const LAY_N = 7, LAY_MOL = [0, 1, 2, 3, 4, 6], LAY_MW = [MW[0], MW[1], MW[2], MW[3], MWCO, 0, MWNH3];
  const CP_MOL = CV_MOL + RG, G_DECK = 9.81, CD_VENT = 0.7, EPS_S = 0.9, H_BACK = 5, WN = 8;
  // Note: linings from the CFAST material database: walls and ceiling GYPSUM 16 mm (k 0.16 W/mK, ρ 790, c 900), floor CONCRETE 0.15 m (k 1.75, ρ 2200, c 1000); back faces to the parent air at 5 W/m²K.
  const LINING = { wall: { k: 0.16, rc: 790 * 900, th: 0.016 }, floor: { k: 1.75, rc: 2200 * 1000, th: 0.15 } };
  const LAY_R = new Float64Array(8), LAY_RB = new Float64Array(8);
  const layTot = (c, i) => (i < 4 ? c.n[i] : c.x[i - 4]);
  const laySet = (c, i, v) => { if (i < 4) c.n[i] = Math.max(0, v); else c.x[i - 4] = Math.max(0, v); };
  function layGeom(z) {
    if (z.lg) return z.lg;
    const A = z.area, H = z.h || z.V / A, L = z.rect ? z.rect.s1 - z.rect.s0 : 100, W = A / L, per = 2 * (L + W);
    const dh = Math.min(z.kind === 'pipe' ? 1.2 : z.doorH || 2.2, H - 0.1);
    // Note: opening spans (m above the floor): door leaf 0..dh, HVAC damper and hull vent valve under the ceiling, leakage and breaches spread over the height.
    z.lg = { A, H, per, dh, door: [0, dh], duct: [H - 0.5, H - 0.1], vent: [H - 0.4, H - 0.1], all: [0, H], Fcf: A / (A + 0.5 * per * H) };
    return z.lg;
  }
  const LW = { c: null, z: null, g: null, par: null, V: 0, U: new Float64Array(LAY_N), D: new Float64Array(LAY_N), nU: 0, nL: 0, nT: 0, Tu: 0, Tl: 0, P: 0 };
  function layNew(c, z) { return { Tu: c.T, u: [0, 0, 0, 0, 0, 0, 0], w: null, zi: layGeom(z).H, t0: ops.clock.t }; }
  // Note: loads a layered room into the workspace (upper U and lower D inventories, layer temperatures); an inconsistent layer falls back to a well-mixed room.
  function layLoad(c, z, par, V) {
    const L = c.lay || (c.lay = layNew(c, z)), W = LW;
    W.c = c; W.z = z; W.g = layGeom(z); W.par = par; W.V = V;
    if (!Array.isArray(L.w) || L.w.length !== 4 || !L.w.every((a) => Array.isArray(a) && a.length === WN && a.every(finiteN))) L.w = [0, 1, 2, 3].map(() => new Array(WN).fill(c.T));
    let nT = 0, nU = 0;
    for (let i = 0; i < LAY_N; i++) { const t = layTot(c, i), f = finiteN(L.u[i]) ? clamp(L.u[i], 0, 1) : 0; W.U[i] = t * f; W.D[i] = t - t * f; }
    for (const i of LAY_MOL) { nT += W.U[i] + W.D[i]; nU += W.U[i]; }
    W.nT = nT; W.nU = nU; W.nL = nT - nU;
    W.P = (nT * RG * c.T) / V;
    W.Tu = nU > 0 && finiteN(L.Tu) && L.Tu > 50 ? L.Tu : c.T;
    W.Tl = W.nL > 1e-9 * nT ? (nT * c.T - nU * W.Tu) / W.nL : W.Tu;
    if (!(W.Tl > 100 && W.Tl < 5000) || !(W.Tu < 5000)) { for (let i = 0; i < LAY_N; i++) { W.D[i] += W.U[i]; W.U[i] = 0; } W.nL = nT; W.nU = 0; W.Tu = W.Tl = c.T; }
    return W;
  }
  function layCount(W) { let u = 0, l = 0; for (const i of LAY_MOL) { u += W.U[i]; l += W.D[i]; } W.nU = u; W.nL = l; }
  const layMolar = (A, n) => { if (!(n > 0)) return 0.029; let m = 0; for (const i of LAY_MOL) m += A[i] * LAY_MW[i]; return m / n; };
  const layZi = (W) => clamp(W.g.H - (W.nU * RG * W.Tu) / W.P / W.g.A, 0, W.g.H);
  // Note: writes the workspace back: heat and mass moved at constant pressure, then both layers compress or expand isentropically together to fill the room (T ∝ (ΣV/V)^(γ−1)).
  function laySave(W) {
    const c = W.c, L = c.lay;
    layCount(W);
    if (!(W.nU > 0)) W.Tu = W.Tl;
    if (!(W.nL > 0)) W.Tl = W.Tu;
    const k = Math.pow((RG * (W.nU * W.Tu + W.nL * W.Tl)) / W.P / W.V, 0.4);
    W.Tu *= k; W.Tl *= k;
    for (let i = 0; i < LAY_N; i++) { const t = W.U[i] + W.D[i]; laySet(c, i, t); L.u[i] = t > 0 ? clamp(W.U[i] / t, 0, 1) : 0; }
    const nT = W.nU + W.nL;
    if (nT > 0) c.T = (W.nU * W.Tu + W.nL * W.Tl) / nT;
    L.Tu = W.Tu;
    const P = (RG * nT * c.T) / W.V;
    L.zi = nT > 0 ? clamp(W.g.H - (W.nU * RG * W.Tu) / P / W.g.A, 0, W.g.H) : W.g.H;
    // Note: once the layer reaches the floor the room is well mixed (all gas counts as the upper layer until cool air enters again).
    if (L.zi < 0.02 * W.g.H) { for (let i = 0; i < LAY_N; i++) L.u[i] = 1; L.Tu = c.T; L.zi = 0; }
  }
  // Note: one fire step: plume mass flow at the interface (Heskestad, general form with the lower layer's density and temperature; in-flame 0.0056·Qc·z/L), products and convective heat into the upper layer; oxygen comes from the air the flame breathes (the lower layer while it reaches the fire).
  function layFireStep(W, Q, hrrpua, dt, pr) {
    const L = W.c.lay, zi = layZi(W), Qc = 0.7 * Q;
    let mp = 0;
    if (Q > 0 && W.nL > 1e-6 * W.nT && zi > 0.02) {
      const ML = layMolar(W.D, W.nL), rhoL = (W.P * ML) / (RG * W.Tl);
      const D = Math.sqrt((4 * Q) / (Math.PI * hrrpua)), q25 = Math.pow(Q, 0.4);
      const Lf = Math.max(0.05, 0.235 * q25 - 1.02 * D), z0 = 0.083 * q25 - 1.02 * D;
      if (zi <= Lf) mp = (0.0056 * Qc * zi) / Lf;
      else {
        const dz = Math.max(zi - z0, 0.05), cp = 1.005, Tl = W.Tl;
        const k1 = 0.196 * Math.cbrt((G_DECK * rhoL * rhoL) / (cp * Tl)), k2 = (2.9 * Math.pow(Qc, 2 / 3)) / Math.pow(Math.sqrt(G_DECK) * cp * rhoL * Tl, 2 / 3);
        mp = k1 * Math.cbrt(Qc) * Math.pow(dz, 5 / 3) * (1 + k2 * Math.pow(dz, -5 / 3));
      }
      const fe = Math.min(0.5, (mp * dt) / Math.max(1e-9, W.nL * ML));
      const dn = W.nL * fe;
      for (let i = 0; i < LAY_N; i++) { const x = W.D[i] * fe; W.D[i] -= x; W.U[i] += x; }
      W.Tu = (W.nU * W.Tu + dn * W.Tl) / Math.max(1e-12, W.nU + dn);
      mp = (dn * ML) / dt;
    }
    L.mp = mp;
    if (pr) {
      // Note: the flame burns the oxygen of the air it entrained, which is now plume gas in the upper layer; only a shortfall comes from the lower layer.
      const a = Math.min(pr.o2, W.U[1]);
      W.U[1] -= a; W.D[1] = Math.max(0, W.D[1] - (pr.o2 - a));
      W.U[2] += pr.co2; W.U[3] += pr.h2o; W.U[4] += pr.co; W.U[5] += pr.soot;
    }
    layCount(W);
    if (Qc > 0 && W.nU > 0) W.Tu += (Qc * 1000 * dt) / (CP_MOL * W.nU);
    L.qRad = 0.3 * Q * 1000;
  }
  // Note: 1-D conduction through a lining (explicit, 8 nodes): surface flux in, convection to the parent air at the back.
  function layConduct(T, qIn, m, Tb, dt) {
    const n = T.length, dx = m.th / (n - 1), a = m.k / dx, cS = (m.rc * dx) / 2, cI = m.rc * dx;
    const sub = Math.max(1, Math.ceil((dt * 3 * a) / cS));
    const h = dt / sub;
    for (let s = 0; s < sub; s++) {
      let prev = T[0];
      const d0 = ((qIn + a * (T[1] - T[0])) * h) / cS;
      for (let i = 1; i < n - 1; i++) { const Ti = T[i]; T[i] += (a * (prev - 2 * Ti + T[i + 1]) * h) / cI; prev = Ti; }
      T[n - 1] += ((a * (prev - T[n - 1]) - H_BACK * (T[n - 1] - Tb)) * h) / cS;
      T[0] += d0;
    }
  }
  // Note: wall heat transfer: convection h = 1.31·ΔT^1/3 (1.52 at the ceiling), upper-layer radiation ε = 1 − exp(−a·Lm) with soot a = 1810·fv·T (Tien–Lee, fv = c/1800 kg/m³) plus CO2/H2O bands ≈ 1 /m·atm, Lm = 3.6 V/A; flame radiation χr·Q half through the layer, the rest on the surfaces; ceiling–floor exchange through the layer.
  function layWallStep(W, dt) {
    const L = W.c.lay, g = W.g, w = L.w, zi = layZi(W), Tb = W.par ? W.par.T : W.Tl;
    const area = [g.A, g.per * (g.H - zi), g.per * zi, g.A];
    const Vu = (W.nU * RG * W.Tu) / W.P;
    let eps = 0;
    if (Vu > 1e-3 && W.nU > 0) {
      const fv = W.U[5] / Vu / 1800, pAtm = (((W.U[2] + W.U[3]) / W.nU) * W.P) / 101325;
      eps = 1 - Math.exp(-(1810 * fv * W.Tu + pAtm) * ((3.6 * Vu) / (area[0] + area[1])));
    }
    L.eps = eps;
    const sg = SIGMA * EPS_S, Tu4 = W.Tu ** 4, T0 = [w[0][0], w[1][0], w[2][0], w[3][0]];
    const hc = (d, k) => Math.max(2, k * Math.cbrt(Math.abs(d))) * d;
    const qc = [hc(W.Tu - T0[0], 1.52), hc(W.Tu - T0[1], 1.31), hc(W.Tl - T0[2], 1.31), hc(W.Tl - T0[3], 1.31)];
    const qr = [eps * sg * (Tu4 - T0[0] ** 4), eps * sg * (Tu4 - T0[1] ** 4), 0.5 * eps * sg * (Tu4 - T0[2] ** 4), g.Fcf * eps * sg * (Tu4 - T0[3] ** 4)];
    const qcf = sg * (1 - eps) * g.Fcf * (T0[0] ** 4 - T0[3] ** 4);
    const Qr = fin(L.qRad, 0), aU = 0.5 * eps * Qr, qf = (Qr - aU) / Math.max(1, area[0] + area[1] + area[2] + area[3]);
    let lossU = area[0] * (qc[0] + qr[0]) + area[1] * (qc[1] + qr[1]) + area[2] * qr[2] + area[3] * qr[3] - aU;
    const lossL = area[2] * qc[2] + area[3] * qc[3];
    // Warning: a thin layer cannot lose more heat in one step than it holds above the coolest surface it sees.
    if (W.nU > 0) { const cap = CP_MOL * W.nU * Math.max(0, W.Tu - Math.min(T0[0], T0[1])); if (lossU > cap / dt) lossU = cap / dt; W.Tu -= (lossU * dt) / (CP_MOL * W.nU); }
    if (W.nL > 0) { const cap = CP_MOL * W.nL * Math.abs(W.Tl - Math.min(T0[2], T0[3])); W.Tl -= (Math.sign(lossL) * Math.min(Math.abs(lossL), cap / dt) * dt) / (CP_MOL * W.nL); }
    const q = [qc[0] + qr[0] - qcf + qf, qc[1] + qr[1] + qf, qc[2] + qr[2] + qf, qc[3] + qr[3] + qcf + qf];
    for (let s = 0; s < 4; s++) layConduct(w[s], q[s], s === 3 ? LINING.floor : LINING.wall, Tb, dt);
    L.qRad = 0;
  }
  // Note: buoyant exchange through the open door leaf (two-zone vent flow): hydrostatic pressure profiles of both layers against the parent air, orifice flow Cd 0.7 per 1/16 of the height, the floor pressure difference solved so that mass out = mass in (the net expansion flow stays with the pressure-driven link flow); outflow from the layer at each height, inflow into the lower layer.
  function layDoorStep(W, Aop, dt, Vpar) {
    const L = W.c.lay, par = W.par;
    L.door = 0; L.doorIn = 0;
    if (!par || !(Aop > 0.02)) return;
    const hd = W.g.dh, w = Aop / hd, zi = layZi(W);
    const MU = layMolar(W.U, W.nU), ML = layMolar(W.D, W.nL);
    let nP = 0, mP = 0;
    for (const i of LAY_MOL) { const t = layTot(par, i); nP += t; mP += t * LAY_MW[i]; }
    if (!(nP > 0)) return;
    const MP = mP / nP, rP = mP / Vpar;
    const rU = W.nU > 0 ? (W.P * MU) / (RG * W.Tu) : rP, rL = W.nL > 0 ? (W.P * ML) / (RG * W.Tl) : rU;
    const N = 16, dz = hd / N;
    let mU = 0, mL = 0, mI = 0;
    const net = (dp0) => {
      mU = 0; mL = 0; mI = 0;
      for (let k = 0; k < N; k++) {
        const zc = (k + 0.5) * dz, below = zc < zi;
        const dp = dp0 + G_DECK * ((rP - rL) * Math.min(zc, zi) + (rP - rU) * Math.max(0, zc - zi));
        if (dp > 0) { const m = CD_VENT * w * dz * Math.sqrt(2 * (below ? rL : rU) * dp); if (below) mL += m; else mU += m; }
        else mI += CD_VENT * w * dz * Math.sqrt(-2 * rP * dp);
      }
      return mU + mL - mI;
    };
    const span = G_DECK * (Math.abs(rP - rL) + Math.abs(rP - rU)) * hd + 1e-3;
    let lo = -span, hi = span;
    for (let it = 0; it < 40; it++) { const mid = 0.5 * (lo + hi); if (net(mid) > 0) hi = mid; else lo = mid; }
    net(0.5 * (lo + hi));
    let s = 1;
    if (mU * dt > 0.3 * W.nU * MU) s = Math.min(s, (0.3 * W.nU * MU) / (mU * dt));
    if (mL * dt > 0.3 * W.nL * ML) s = Math.min(s, (0.3 * W.nL * ML) / (mL * dt));
    mU *= s; mL *= s; mI *= s;
    const fU = W.nU > 0 ? (mU * dt) / MU / W.nU : 0, fL = W.nL > 0 ? (mL * dt) / ML / W.nL : 0, fI = Math.min(0.5, (mI * dt) / MP / nP);
    const dnU = fU * W.nU, dnL = fL * W.nL, dnI = fI * nP;
    for (let i = 0; i < LAY_N; i++) {
      const oU = W.U[i] * fU, oL = W.D[i] * fL, inn = layTot(par, i) * fI;
      W.U[i] -= oU; W.D[i] += inn - oL;
      laySet(par, i, layTot(par, i) + oU + oL - inn);
    }
    const nl1 = W.nL - dnL;
    W.Tl = nl1 + dnI > 0 ? (nl1 * W.Tl + dnI * par.T) / (nl1 + dnI) : W.Tl;
    const np1 = nP - dnI + dnU + dnL;
    if (np1 > 0) par.T = ((nP - dnI) * par.T + dnU * W.Tu + dnL * W.Tl) / np1;
    layCount(W);
    L.door = mU + mL; L.doorIn = mI;
  }
  function layerFire(c, z, f, Q, dt, pr) {
    if (!c.lay && !(Q > 0.05)) { for (const [i, k] of [[1, 'o2'], [2, 'co2'], [3, 'h2o'], [4, 'co'], [5, 'soot']]) laySet(c, i, layTot(c, i) + (k === 'o2' ? -pr[k] : pr[k])); return; }
    const W = layLoad(c, z, comp(z.parent), COMPS[CIDX[c.id]].V);
    layFireStep(W, Q, hrrpuaOf(f), dt, pr);
    laySave(W);
  }
  // Note: walls and the door of every layered room; the layer ends when no fire burns, the layers are within 0.3 K and the linings within 1 K of the gas.
  function layerTick(dt) {
    for (const z of ZLIST) {
      const c = comp(z.cid);
      if (!c.lay) continue;
      const b = BNDS[BIDX[z.door]], sb = S.bnd[z.door];
      const W = layLoad(c, z, comp(z.parent), COMPS[CIDX[z.cid]].V);
      layWallStep(W, dt);
      layDoorStep(W, sb.pos * b.area + b.leak * (2 - sb.cond), dt, COMPS[CIDX[z.parent]].V);
      laySave(W);
      const L = c.lay;
      if (S.fire.list.some((f) => f.compartment === z.cid && f.stage !== 'out')) continue;
      const Tl = W.Tl;
      if (L.zi > 0 && Math.abs(W.Tu - Tl) < 0.3) { for (let i = 0; i < LAY_N; i++) L.u[i] = 1; L.Tu = c.T; L.zi = 0; }
      if (L.zi === 0 && L.w.every((a) => Math.abs(a[0] - c.T) < 1)) delete c.lay;
    }
  }
  // Note: gas at a height z (m above the floor) of a compartment: the layer there in a layered room, else the mixed gas.
  function layerAir(cid, zh) {
    const c = comp(cid), L = c && c.lay, z = ZBY[cid];
    if (!L || !z) { const a = airOf(cid); return { X: a.X, ppO2: a.ppO2, ppCO2: pp(c, 2), T: c.T, coPpm: a.coPpm, nh3Ppm: a.nh3Ppm, soot: a.soot, upper: false, zi: null }; }
    const V = COMPS[CIDX[cid]].V;
    let nT = 0, nU = 0;
    for (const i of LAY_MOL) { const t = layTot(c, i); nT += t; nU += t * clamp(fin(L.u[i], 0), 0, 1); }
    const nL = nT - nU, P = (nT * RG * c.T) / V;
    const Tu = nU > 0 ? L.Tu : c.T, Tl = nL > 1e-9 * nT ? (nT * c.T - nU * Tu) / nL : Tu;
    const up = (nU > 1e-9 * nT && !(zh < fin(L.zi, 0))) || !(nL > 1e-9 * nT);
    const n = up ? nU : nL, T = up ? Tu : Tl, Vk = (n * RG * T) / P;
    const of = (i) => { const t = layTot(c, i), f = clamp(fin(L.u[i], 0), 0, 1); return up ? t * f : t * (1 - f); };
    const X = of(1) / n;
    return { X, ppO2: (X * P) / 1000, ppCO2: ((of(2) / n) * P) / 1000, T, coPpm: (1e6 * of(4)) / n, nh3Ppm: (1e6 * of(6)) / n, soot: Vk > 0 ? of(5) / Vk : 0, upper: up, zi: L.zi };
  }
  const gasTempAt = (cid, zh) => layerAir(cid, zh).T;
  // Note: height of a world position above its room's floor (fire-zone rooms), null elsewhere.
  function heightIn(cid, p) { const z = ZBY[cid]; return z && z.rect && p ? z.rect.r1 - 1 - Math.hypot(p[0], p[2]) : null; }
  function layerView(cid) {
    const c = comp(cid), z = ZBY[cid];
    if (!c) return null;
    const a = airOf(cid), od = odOf(a.soot), g = z ? layGeom(z) : null;
    const base = { compartment: cid, layered: false, zi: g ? g.H : null, ceilingH: g ? g.H : null, upperTempC: c.T - K0, lowerTempC: c.T - K0, upperOD: od, lowerOD: od, floorRho: z && z.rect ? z.rect.r1 - 1 : null };
    if (!c.lay || !z) return base;
    const u = layerAir(cid, g.H), l = layerAir(cid, 0), L = c.lay;
    return Object.assign(base, { layered: true, zi: L.zi, upperTempC: u.T - K0, lowerTempC: l.T - K0, upperOD: odOf(u.soot), lowerOD: odOf(l.soot), upperCoPpm: u.coPpm, lowerCoPpm: l.coPpm, upperO2Pct: 100 * u.X, lowerO2Pct: 100 * l.X, emissivity: fin(L.eps, 0), plumeKgS: fin(L.mp, 0), doorOutKgS: fin(L.door, 0), ceilingC: L.w ? L.w[0][0] - K0 : null });
  }
  // Note: atmoTick hooks. Share of an opening's flow drawn from the upper layer: the part of its span above the interface.
  function layPhi(s, bndId) {
    const z = ZBY[s.id];
    if (!z) return 0;
    const g = layGeom(z), b = bndId ? BNDS[BIDX[bndId]] : null, zi = fin(s.lay.zi, g.H);
    const sp = !b ? g.all : b.vac ? g.vent : b.kind === 'door' ? g.door : b.kind === 'duct' ? g.duct : g.all;
    return clamp((sp[1] - zi) / Math.max(1e-3, sp[1] - sp[0]), 0, 1);
  }
  function layVacPhi(s, cid, A) {
    const z = ZBY[cid];
    if (!z || !(A > 0)) return 0;
    const g = layGeom(z), zi = fin(s.lay.zi, g.H), av = VAC_OF[cid] ? vacArea(cid) : 0;
    const pv = clamp((g.vent[1] - zi) / (g.vent[1] - g.vent[0]), 0, 1), pa = clamp((g.H - zi) / g.H, 0, 1);
    return (av * pv + (A - av) * pa) / A;
  }
  // Note: removes nMove mol from a layered compartment (a share phi from the upper layer), keeps the layer shares and the mean temperature (energy leaves at each layer's temperature); r[0..6] removed, r[7] their temperature.
  function layTake(s, phi, nMove, r) {
    const L = s.lay, u = L.u;
    let nT = 0, nU = 0;
    for (const i of LAY_MOL) { const t = layTot(s, i); nT += t; nU += t * u[i]; }
    const nL = nT - nU;
    let Tu = nU > 0 ? L.Tu : s.T, Tl = nL > 1e-9 * nT ? (nT * s.T - nU * Tu) / nL : Tu;
    if (!(Tl > 50)) { Tu = s.T; Tl = s.T; }
    let dU = Math.min(phi * nMove, nU);
    const dL = Math.min(nMove - dU, nL);
    dU = Math.min(nU, nMove - dL);
    const fU = nU > 0 ? dU / nU : 0, fL = nL > 0 ? dL / nL : 0;
    for (let i = 0; i < LAY_N; i++) {
      const t = layTot(s, i), U = t * u[i], xu = U * fU, xl = (t - U) * fL, t1 = t - xu - xl;
      r[i] = xu + xl; laySet(s, i, t1);
      if (t1 > 0) u[i] = clamp((U - xu) / t1, 0, 1);
    }
    const n1 = nT - dU - dL;
    r[7] = dU + dL > 0 ? (dU * Tu + dL * Tl) / (dU + dL) : s.T;
    if (n1 > 0) s.T = (nT * s.T - dU * Tu - dL * Tl) / n1;
    return r;
  }
  // Note: adds r to a layered compartment, a share toU into the upper layer; 'mix' exchanges mix their energy here (constant pressure), 'flow' leaves the mean to the energy balance and books the upper share for layFlowEnergy.
  function layPut(s, r, toU, mode) {
    const L = s.lay, u = L.u;
    let nT = 0, nU = 0, nIn = 0;
    for (const i of LAY_MOL) { const t = layTot(s, i); nT += t; nU += t * u[i]; nIn += r[i]; }
    for (let i = 0; i < LAY_N; i++) { const t = layTot(s, i), t1 = t + r[i]; laySet(s, i, t1); if (t1 > 0) u[i] = clamp((t * u[i] + r[i] * toU) / t1, 0, 1); }
    if (mode === 'mix') {
      if (nT + nIn > 0) s.T = (nT * s.T + nIn * r[7]) / (nT + nIn);
      if (toU > 0 && nU + toU * nIn > 0) L.Tu = ((nU > 0 ? nU * L.Tu : 0) + toU * nIn * r[7]) / (nU + toU * nIn);
    } else if (toU > 0) { L.inN = fin(L.inN, 0) + toU * nIn; L.inNT = fin(L.inNT, 0) + toU * nIn * r[7]; }
  }
  // Note: energy balance hook: the upper layer takes the same isentropic factor as the mean and the enthalpy (γ·T_in) of the gas booked into it.
  function layFlowEnergy(s, k) {
    const L = s.lay, inN = fin(L.inN, 0);
    let nU = 0;
    for (const i of LAY_MOL) nU += layTot(s, i) * L.u[i];
    const n0 = nU - inN;
    if (n0 > 0) L.Tu = (n0 * L.Tu * k + 1.4 * fin(L.inNT, 0)) / (n0 + inN);
    else if (inN > 0) L.Tu = (1.4 * L.inNT) / inN;
    L.inN = 0; L.inNT = 0;
  }
  // Note: a pressure-driven link flow of nMove mol from up to dn when either side is layered; returns the moved amounts (r[7] = their temperature).
  function layLink(L, up, dn, nMove) {
    const r = LAY_R;
    if (up.lay) layTake(up, layPhi(up, L.bnd), nMove, r);
    else { let nT = 0; for (const i of LAY_MOL) nT += layTot(up, i); const f = nT > 0 ? nMove / nT : 0; for (let i = 0; i < LAY_N; i++) { r[i] = layTot(up, i) * f; laySet(up, i, layTot(up, i) - r[i]); } r[7] = up.T; }
    if (dn.lay) layPut(dn, r, layPhi(dn, L.bnd) * (BNDS[BIDX[L.bnd]] && BNDS[BIDX[L.bnd]].kind === 'door' ? 0 : 1), 'flow');
    else for (let i = 0; i < LAY_N; i++) laySet(dn, i, layTot(dn, i) + r[i]);
    return r;
  }
  // Note: fan / HVAC mixing exchange (fractions fa, fb of each side) when either side is layered: out of a room from the layer at the opening, into a room through a door into the lower layer, through the ceiling damper into the layer there (CFAST: a mechanical vent feeds the layer at its height).
  function layMix(L, ca, cb, fa, fb) {
    const ra = LAY_R, rb = LAY_RB;
    const grab = (s, f, r) => {
      let nT = 0; for (const i of LAY_MOL) nT += layTot(s, i);
      if (s.lay) return layTake(s, layPhi(s, L.bnd), nT * f, r);
      for (let i = 0; i < LAY_N; i++) { r[i] = layTot(s, i) * f; laySet(s, i, layTot(s, i) - r[i]); }
      r[7] = s.T; return r;
    };
    const door = BNDS[BIDX[L.bnd]] && BNDS[BIDX[L.bnd]].kind === 'door';
    const give = (s, r) => { if (s.lay) layPut(s, r, door ? 0 : layPhi(s, L.bnd), 'mix'); else for (let i = 0; i < LAY_N; i++) laySet(s, i, layTot(s, i) + r[i]); };
    grab(ca, fa, ra); grab(cb, fb, rb);
    give(ca, rb); give(cb, ra);
  }
  // Note: water mist in a layered room: droplets evaporate on the heat above 25 °C of both layers (time constant 180 s as before), cooling each layer by its share; vapour stays in that layer.
  function layMist(c, z, q, dt) {
    const W = layLoad(c, z, comp(z.parent), COMPS[CIDX[c.id]].V);
    const T0 = K0 + 25, eU = W.nU > 0 ? CP_MOL * W.nU * Math.max(0, W.Tu - T0) : 0, eL = W.nL > 0 ? CP_MOL * W.nL * Math.max(0, W.Tl - T0) : 0;
    const pSat = psat(c.T - K0), pH = pp(c, 3);
    const room = Math.max(0, ((pSat - pH) * 1000 * z.V) / (RG * c.T)) * MW[3];
    const evap = Math.max(0, Math.min(q, ((eU + eL) * (1 - Math.exp(-dt / 180))) / L_COND + 0.02 * q, room));
    const sU = eU + eL > 0 ? eU / (eU + eL) : 0, J = evap * L_COND, mol = evap / MW[3];
    if (W.nU > 0) W.Tu -= (J * sU) / (CP_MOL * W.nU);
    if (W.nL > 0) W.Tl -= (J * (1 - sU)) / (CP_MOL * W.nL);
    W.U[3] += mol * sU; W.D[3] += mol * (1 - sU);
    laySave(W);
    return evap;
  }
  // Note: validation facility (no plant state touched): the same layer equations on a free-standing room L×W×H with fire Q(t) kW, a door (doorW × doorH) or a floor leak holding ambient pressure; returns the interface height and layer temperatures over time.
  function twoZoneCase(o) {
    o = o || {};
    const Lx = o.L || 5, Wy = o.W || 5, Hh = o.H || 3, V = Lx * Wy * Hh, T0 = (Number.isFinite(o.T0C) ? o.T0C : 20) + K0, P0 = (o.PkPa || 101.325) * 1000, dt = o.dt || 1;
    const z = { key: 'case', kind: 'case', area: Lx * Wy, h: Hh, V, rect: { s0: 0, s1: Lx, y0: 0, y1: Wy }, doorH: o.doorH || 2 };
    const air = (vol) => { const n = (P0 * vol) / (RG * T0); return { id: 'case', T: T0, n: [0.79 * n, 0.21 * n, 0, 0], x: [0, 0, 0] }; };
    const c = air(V), par = air(1e7);
    const g = layGeom(z), Aop = (o.doorW || 0) * g.dh, r = new Float64Array(8), out = [];
    const every = o.every || 1;
    for (let k = 0; k * dt < (o.tEnd || 600); k++) {
      const t = k * dt, Q = typeof o.Q === 'function' ? o.Q(t) : o.Q || 500, m = (Q * dt) / DHC;
      let W = layLoad(c, z, par, V);
      layFireStep(W, Q, o.hrrpua || 500, dt, { o2: (Q * dt) / 13100 / MW[1], co2: (m * 1.5) / MW[2], h2o: (m * 0.7) / MW[3], co: (m * 0.03) / MWCO, soot: m * (o.ySoot || 0.08) });
      laySave(W);
      W = layLoad(c, z, par, V);
      layWallStep(W, dt);
      layDoorStep(W, Aop, dt, 1e7);
      laySave(W);
      // Note: the expansion leaves through the door (from the layers at its height) or, closed, through a leak at the floor; both layers relax isentropically to ambient pressure.
      for (let it = 0; it < 3; it++) {
        let nT = 0; for (const i of LAY_MOL) nT += layTot(c, i);
        const P = (nT * RG * c.T) / V;
        if (!(P > P0 * (1 + 1e-9))) break;
        const kT = Math.pow(P0 / P, 0.4 / 1.4);
        c.T *= kT; c.lay.Tu *= kT;
        const need = nT - (P0 * V) / (RG * c.T);
        if (need > 0) layTake(c, Aop > 0 ? clamp((g.dh - c.lay.zi) / g.dh, 0, 1) : 0, need, r);
      }
      if ((k + 1) % Math.max(1, Math.round(every / dt)) === 0) { const W2 = layLoad(c, z, par, V); out.push({ t: +(t + dt).toFixed(3), zi: +c.lay.zi.toFixed(3), TuC: +(W2.Tu - K0).toFixed(1), TlC: +(W2.Tl - K0).toFixed(1), plumeKgS: +fin(c.lay.mp, 0).toFixed(3), eps: +fin(c.lay.eps, 0).toFixed(3), doorKgS: +fin(c.lay.door, 0).toFixed(3), ceilingC: +(c.lay.w[0][0] - K0).toFixed(1) }); }
    }
    return out;
  }
  // ---------------------------------------------------------------- water mist (fixed systems, 1 s)
  function mistTick(dt) {
    const W = S.water.tanks['water.reserve'];
    for (const z of ZLIST) {
      if (!z.mist) continue;
      const m = S.fire.mist[z.key], id = 'fire.mist.' + z.key, d = REG.get(id);
      const want = m.on && m.mode !== 'off';
      const powered = (d && d.load ? d.load.powered() : true) && fin(m.cond, 1) > 0.2;
      const design = (0.25 * z.area) / 60; // Note: 0.25 L/min per m2 of floor (high-pressure water mist, assumption).
      m.flowing = false;
      if (d && d.load) d.load.setDemand(want ? 45 : 0.2);
      if (!want) { m.flow = 0; continue; }
      if (!powered || W.L <= 0) { m.flow = 0; raiseOnce('mistdry:' + z.key, 'E-FIR-1005', id, !powered ? 'pump has no supply' : 'reserve tank empty'); continue; }
      clearLatch('mistdry:' + z.key);
      const q = Math.min(design * dt, W.L);
      W.L -= q; m.used += q; m.flow = q / dt; m.flowing = true;
      S.water.ledger.fireWater += q;
      const c = comp(z.cid);
      // Note: part of the mist evaporates (cooling the gas, raising humidity up to saturation); the rest drains to the grey tank.
      let evap;
      // Note: SMOKE-LAYER: in a layered room the droplets cool each layer by its heat above 25 °C (layMist).
      if (c.lay) evap = layMist(c, z, q, dt);
      else {
        const Ceff = 3 * 1.2 * z.V * 1005;
        const dTgas = Math.max(0, c.T - (K0 + 25));
        const evapCap = (Ceff * dTgas * (1 - Math.exp(-dt / 180))) / 2.6e6;
        const pSat = psat(c.T - K0), pH = pp(c, 3);
        const room = Math.max(0, ((pSat - pH) * 1000 * z.V) / (RG * c.T)) * MW[3];
        evap = Math.min(q, evapCap + 0.02 * q, room);
        c.T -= (evap * 2.6e6) / Ceff;
        c.n[3] += evap / MW[3];
      }
      S.water.tanks['water.grey'].L += (q - evap) * 0.6;
      S.water.ledger.fireLost += (q - evap) * 0.4;
      // Note: C12-PLANT-A: the soak-time stop of an automatic discharge is the installed fire_detection program (mist supervision).
    }
  }
  // Note: zone flame detector and gas temperature seen by a mist system.
  const mistFlame = (z) => S.fire.list.some((f) => f.compartment === z.cid && (f.stage === 'flame' || f.stage === 'suppressed' || f.stage === 'smoulder'));
  const mistGasC = (z) => { const c = comp(z.cid); return Math.max(c.T, c.lay ? c.lay.Tu : 0) - K0; };
  function startMist(key, why, auto) {
    const m = S.fire.mist[key];
    if (!m || m.mode === 'off' || m.on) return false;
    m.on = true; m.auto = !!auto; m.t0 = ops.clock.t; m.quietSince = ops.clock.t;
    raiseOnce('mist:' + key + ':' + m.t0, 'E-FIR-1004', 'fire.mist.' + key, why);
    return true;
  }
  // ---------------------------------------------------------------- detection and the fire response controller (5 s)
  const PANEL = 'fire.panel', PANEL_HOLD_S = 86400, PANEL_RECHARGE_S = 43200;
  function panelAlive() { const d = REG.get(PANEL); return !!d && S.fire.panel.cond > 0 && ((d.load && d.load.powered()) || S.fire.panel.bat > 0); }
  function panelPower(dt) {
    const P = S.fire.panel, d = REG.get(PANEL), mains = !!(d && d.load && d.load.powered());
    if (mains) P.bat = Math.min(1, P.bat + dt / PANEL_RECHARGE_S); else P.bat = Math.max(0, P.bat - dt / PANEL_HOLD_S);
    if (!mains) raiseOnce('panelbat', 'E-FIR-1007', PANEL, 'charger supply lost; battery ' + Math.round(P.bat * 100) + ' %'); else clearLatch('panelbat');
    if (!mains && P.bat < 0.1) raiseOnce('panellow', 'E-FIR-1008', PANEL, 'battery ' + Math.round(P.bat * 100) + ' %'); else if (P.bat > 0.2) clearLatch('panellow');
  }
  // Note: what a compartment's detector head measures: mixed gas, plus the plume near field (10 m) in open volumes.
  function detReading(cid) {
    const a = airOf(cid), V = COMPS[CIDX[cid]].V;
    let soot = a.soot, co = a.coPpm;
    if (V > NEAR_V) { const nf = nearField(cid, null, 10); soot += nf.soot; co += (1e6 * nf.co * RG * a.T) / (a.P * 1000 || 1); }
    const flame = S.fire.list.some((f) => f.compartment === cid && (f.stage === 'flame' || f.stage === 'suppressed') && f.heatKW > (V > NEAR_V ? 100 : 20));
    // Note: SMOKE-LAYER: the heads sit on the ceiling, in the upper layer of a layered room.
    if (a.c.lay && ZBY[cid]) { const h = layerAir(cid, layGeom(ZBY[cid]).H - 0.05); return { smoke: odOf(h.soot), co: h.coPpm, nh3: h.nh3Ppm, tempC: h.T - K0, flame }; }
    return { smoke: odOf(soot), co, nh3: a.nh3Ppm, tempC: a.T - K0, flame };
  }
  // Note: C12-PLANT-A: detector heads sample every 5 s (sensor); alarm, confirmation, zone response and mist supervision are the installed fire_detection program, the manual, reset and isolation actions its procedures.
  const detOf = (cid) => S.fire.det[cid] || ((detGen += 1), (S.fire.det[cid] = { alarm: false, confirmed: false, kind: null, t: null, level: 0 }));
  function detSample(dt) {
    panelPower(dt);
    if (!panelAlive()) return;
    for (const c of COMPS) {
      if (!fireComp(c.id)) continue;
      const det = detOf(c.id);
      if (det.cond !== undefined && det.cond <= 0) continue;
      const r = detReading(c.id);
      det.last = { smoke: r.smoke, co: r.co, nh3: r.nh3, tempC: r.tempC, flame: r.flame };
      det.lastT = ops.clock.t;
    }
  }
  // Note: C12-PLANT-A: panel poll of one head: a read by the panel program takes a fresh sample unless the loop sampled it within the last second.
  function detPoll(cid) {
    const det = detOf(cid);
    if (det.last && ops.clock.t - fin(det.lastT, -1e9) < 1) return det;
    if (!panelAlive() || (det.cond !== undefined && det.cond <= 0)) return det;
    const r = detReading(cid);
    det.last = { smoke: r.smoke, co: r.co, nh3: r.nh3, tempC: r.tempC, flame: r.flame };
    det.lastT = ops.clock.t;
    return det;
  }
  function detectTick(dt) {
    detSample(dt);
  }
  // Note: panel zone registers: rising and falling edges report the documented codes and fire ALARM / CONFIRMED / CLEAR from the detector.
  function detSet(cid, k, v) {
    const det = detOf(cid), detId = 'fire.det.' + zoneKey(cid), label = COMPS[CIDX[cid]].label, t = ops.clock.t;
    const evFire = (name, payload) => { try { if (ops.events && ops.events.fire) ops.events.fire(detId, name, payload || {}, { source: detId, host: PANEL }); } catch (e) { H.warn('plant: ' + detId + ' ' + name + ' event failed'); } };
    if (k === 'alarm') {
      if (v && !det.alarm) {
        const r = det.last || {}, kind = det.kind && det.kind !== 'none' ? det.kind : 'smoke';
        det.alarm = true; det.kind = kind; det.t = t; det.responded = false; det.quiet = 0;
        det.level = kind === 'smoke' ? fin(r.smoke, 0) : kind === 'co' ? fin(r.co, 0) : kind === 'nh3' ? fin(r.nh3, 0) : 0;
        if (kind === 'nh3') raiseOnce('nh3det:' + cid + ':' + t, 'E-TOX-1102', detId, 'NH3 ' + Math.round(fin(r.nh3, 0)) + ' ppm in ' + label);
        else if (kind === 'manual') raiseOnce('firetrig:' + cid + ':' + t, 'E-FIR-1001', detId, 'manual fire alarm (' + (det.src || 'panel') + ') in ' + label);
        else raiseOnce('firedet:' + cid + ':' + t, 'E-FIR-1001', detId, (kind === 'smoke' ? 'smoke ' + fin(r.smoke, 0).toFixed(3) + ' OD/m' : 'CO ' + Math.round(fin(r.co, 0)) + ' ppm') + ' in ' + label);
        H.events.emit('ops-fire-detect', { detector: detId, compartment: cid, kind, change: 'alarm', t });
        evFire('ALARM', { kind });
      } else if (!v && det.alarm) {
        det.alarm = false; det.confirmed = false; det.pre = false; det.quiet = 0;
        H.events.emit('ops-fire-detect', { detector: detId, compartment: cid, kind: det.kind, change: 'clear', t });
        det.kind = null;
        evFire('CLEAR');
      }
    } else if (k === 'confirmed') {
      if (v && !det.confirmed && det.alarm) {
        const r = det.last || {};
        det.confirmed = true; det.tc = t;
        raiseOnce('fireconf:' + cid + ':' + det.t, 'E-FIR-1002', detId, 'fire confirmed in ' + label + (r.flame ? ' (flame detector)' : r.tempC > 57 ? ' (heat ' + Math.round(r.tempC) + ' degC)' : r.co > 150 ? ' (CO ' + Math.round(r.co) + ' ppm)' : det.manual ? ' (manual alarm)' : ''));
        H.events.emit('ops-fire-detect', { detector: detId, compartment: cid, kind: det.kind, change: 'confirmed', t });
        evFire('CONFIRMED');
      } else if (!v) det.confirmed = false;
    } else if (k === 'vent_stopped') {
      if (v && !det.ventStopped) { det.ventStopped = t; const parts = ventParts(cid); if (parts.length) raiseOnce('vstop:' + cid + ':' + t, 'E-FIR-1003', PANEL, label + ': ' + parts.join(', ') + ' commanded closed (' + (det.kind === 'nh3' ? 'toxic release' : det.kind === 'manual' ? 'manual alarm' : 'smoke detected') + ')'); }
      else if (!v) det.ventStopped = null;
    } else if (k === 'kind') det.kind = v === 'none' ? null : v;
    else det[k] = v;
  }
  // Note: ventilation openings of a compartment: a zone's HVAC damper; ring cells and lobbies their two gate ducts; the Home Core its supply duct; none for the open garden.
  function ventParts(cid) {
    const z = ZBY[cid];
    if (z) return [z.vent];
    const out = [];
    for (let i = 0; i < 12; i++) if (cellBeforeGate(i) === cid || cellAfterGate(i) === cid) out.push('bnd.gate_' + H.C.GATE_TAGS[i] + '_duct');
    if (cid === 'atm.home_core') out.push('bnd.home_core_duct');
    return out;
  }
  function isoParts(cid) {
    const z = ZBY[cid];
    if (z) return [z.door, z.vent];
    const out = [];
    for (let i = 0; i < 12; i++) if (cellBeforeGate(i) === cid || cellAfterGate(i) === cid) for (const p of [0, 1, 2].map((di) => `bnd.gate_${H.C.GATE_TAGS[i]}_door_${di}`).concat([`bnd.gate_${H.C.GATE_TAGS[i]}_membrane`, `bnd.gate_${H.C.GATE_TAGS[i]}_duct`])) out.push(p);
    if (cid === 'atm.home_core') out.push('bnd.home_core_portal', 'bnd.home_core_duct');
    return out;
  }
  // Note: boundaries reset_zone returns to auto: the ventilation openings and a zone's door.
  const releaseParts = (cid) => ventParts(cid).concat(ZBY[cid] ? [ZBY[cid].door] : []);
  // Note: gate arches bounding a ring volume (empty for rooms and the other volumes).
  function gatesOf(cid) { const out = []; if (ZBY[cid]) return out; for (let i = 0; i < 12; i++) if (cellBeforeGate(i) === cid || cellAfterGate(i) === cid) out.push('bnd.gate_' + H.C.GATE_TAGS[i]); return out; }
  JOBS.zone_iso = (j) => {
    if (j.parts.every((p) => partSealed(p))) { endJob(j, { status: 'done', note: j.parts.length + ' boundaries sealed' }); return; }
    const stalled = j.parts.filter((p) => S.bnd[p].stall || S.bnd[p].jam || (Math.abs(S.bnd[p].pos) < 1e-3 && !partSealed(p)));
    if (ops.clock.t - j.t0 > 15 && stalled.length && j.parts.every((p) => S.bnd[p].pos < 1e-3 || S.bnd[p].stall || S.bnd[p].jam)) { raiseOnce('ziso:' + j.op, 'E-FIR-1009', PANEL, stalled.join(', ') + ' not sealed'); endJob(j, { status: 'failed', error: { code: 'E-FIR-1009', detail: stalled.join(', ') + ' not sealed' } }); return; }
    if (ops.clock.t - j.t0 > 400) endJob(j, { status: 'failed', error: { code: 'E-FIR-1009', detail: 'timeout' } });
  };
  // Note: test facility (not reachable from terminals): a manual alarm through the installed fire_manual_alarm procedure, as the zone call point would start it.
  function manualTrigger(cid, src) {
    if (!fireComp(cid)) return { ok: false, reason: 'unknown compartment ' + cid };
    if (!panelAlive()) return { ok: false, reason: 'fire panel has no supply' };
    if (!aLive('plant.fire_manual_alarm')) return { ok: false, reason: 'no installed program plant.fire_manual_alarm' };
    detOf(cid).src = src || 'panel';
    const r = ops.prog.invoke('plant.fire_manual_alarm', { args: { det: 'fire.det.' + zoneKey(cid) }, ctx: { source: src || 'test' }, name: 'TRIGGER', by: src || 'test', policy: 'QUEUE' });
    return r.ok ? { ok: true, run: r.runId } : { ok: false, reason: r.note || r.code };
  }
  // ---------------------------------------------------------------- trace contaminant removal (5 s)
  // Note: soot deposits on surfaces (time constant 2 h); ECLSS trace-contaminant control (catalytic oxidiser CO→CO2, sorbent/condensate for NH3, HEPA) treats the volumes each processing unit serves.
  const TCCS = { 'lss.eclss_a': 40, 'lss.eclss_b': 8 };
  function toxTick(dt) {
    const T = S.tox;
    const dep = 1 - Math.exp(-dt / 7200);
    for (const c of COMPS) { const x = comp(c.id).x; if (x[1] > 0) { const d = x[1] * dep; x[1] -= d; T.removed.soot += d; } }
    for (const [id, Q] of Object.entries(TCCS)) {
      const u = S.eclss[id];
      if (!u.processing) continue;
      const lists = [u.served || []];
      if (id === 'lss.eclss_a') lists.push(['atm.garden', 'atm.spindle']);
      for (const list of lists) {
        let V = 0, any = false;
        for (const cid of list) { if (CIDX[cid] === undefined) continue; V += COMPS[CIDX[cid]].V; const x = comp(cid).x; if (x[0] + x[1] + x[2] > 0) any = true; }
        if (!any || !(V > 0)) continue;
        const k = Math.min(0.5, (Q * dt) / V);
        for (const cid of list) {
          const c = comp(cid), x = c.x;
          const dco = x[0] * k * 0.95, ds = x[1] * k * 0.99, dn = x[2] * k * 0.9;
          x[0] -= dco; x[1] -= ds; x[2] -= dn; c.n[2] += dco;
          T.removed.co += dco; T.removed.soot += ds; T.removed.nh3 += dn;
        }
      }
    }
  }
  // ---------------------------------------------------------------- ammonia lines (double walled, pressurised lower-hull runs of loops A, C, D)
  const NH3_LINES = { a: { inv0: 6000, sector: 3, pipe: 'atm.pipeway.a' }, c: { inv0: 4000, sector: 4, pipe: 'atm.pipeway.c' }, d: { inv0: 3000, sector: 5, pipe: 'atm.pipeway.d' } };
  const NH3_MAWP = 3500, NH3_RELIEF = 3800, NH3_TRAP = 0.08; // Note: kPa; trapped fraction of the inventory between closed isolation valves.
  // Note: NH3 saturation pressure (kPa) from the NIST Antoine fit (239–371 K), clamped above.
  const psatNH3 = (tc) => { const TK = Math.min(400, Math.max(200, tc + K0)); return 100 * Math.pow(10, 4.4854 - 926.132 / (TK - 32.98)); };
  function nh3Pressure(k) { const L = S.thermal[k]; return Math.max(800, psatNH3(Math.max(L.Tr, L.Ts))); }
  function nh3Tick(dt) {
    for (const [k, D] of Object.entries(NH3_LINES)) {
      const id = 'thermal.nh3_line_' + k, n = S.nh3[id], d = REG.get(id);
      const powered = d && d.load ? d.load.powered() : true;
      // Note: isolation valves move at 10 %/s while powered; the annulus monitor and valve controller run on the loop's sector bus.
      if (powered) { const tgt = n.isolate ? 0 : 1; n.valve += clamp(tgt - n.valve, -0.1 * dt, 0.1 * dt); }
      const P = nh3Pressure(k);
      n.P = P;
      const pc = cP(comp(D.pipe));
      // Note: overpressure beyond MAWP fatigues the walls; the mechanical relief vents ammonia outboard above 38 bar.
      if (P > NH3_MAWP) { n.stressIn += ((P / NH3_MAWP - 1) * dt) / 600; if (n.holeIn > 0) n.stressOut += ((P / NH3_MAWP - 1) * dt) / 600; }
      if (n.stressIn >= 1 && n.holeIn < 2e-4) n.holeIn = 2e-4;
      if (n.stressOut >= 1 && n.holeOut < 2e-4) n.holeOut = 2e-4;
      if (P > NH3_RELIEF && n.inv > 0) { const q = Math.min(1 * dt, n.inv); n.inv -= q; n.relief = true; raiseOnce('nh3rel:' + k, 'E-TOX-1105', id, Math.round(P / 100) + ' bar'); } else { n.relief = false; if (P < NH3_RELIEF * 0.9) clearLatch('nh3rel:' + k); }
      // Note: annulus: 100 kPa nitrogen blanket; an inner-wall leak fills it to line pressure, an outer-wall leak vents it to the pipeway.
      const annTarget = n.holeIn > 0 ? P : n.holeOut > 0 ? pc : 100;
      n.ann += (annTarget - n.ann) * (1 - Math.exp(-dt / 20));
      const leak = Math.abs(n.ann - 100) > 50;
      if (leak && powered) raiseOnce('nh3ann:' + k, 'E-TOX-1103', id, 'annulus ' + Math.round(n.ann) + ' kPa'); else if (!leak) clearLatch('nh3ann:' + k);
      // Note: release only through both walls; the inventory behind the leak is the whole outer loop while the valves are open, the trapped segment when closed.
      const avail = n.valve > 0.05 ? n.inv : Math.min(n.inv, n.trapped);
      if (n.holeIn > 0 && n.holeOut > 0 && avail > 0) {
        const A = Math.min(n.holeIn, n.holeOut);
        const mdot = 0.6 * A * Math.sqrt(2 * 610 * Math.max(0, (P - pc) * 1000));
        const q = Math.min(mdot * dt, avail);
        n.inv -= q; if (n.valve <= 0.05) n.trapped = Math.max(0, n.trapped - q);
        n.released += q; S.tox.released.nh3 += q;
        comp(D.pipe).x[2] += q / MWNH3;
      }
      if (n.valve > 0.05) n.trapped = NH3_TRAP * n.inv;
      // Note: C12-PLANT-A: automatic isolation on a release or annulus leak is the installed nh3_protection program (isolate_request).
    }
  }
  // Note: fraction of radiator rejection a loop keeps: isolation valves closed or ammonia lost stop the outer loop.
  function nh3Factor(k) { const n = S.nh3 && S.nh3['thermal.nh3_line_' + k]; if (!n) return 1; return sat(n.valve) * sat(n.inv / (0.5 * NH3_LINES[k].inv0)); }
  function nh3Damage(k, hit) {
    const n = S.nh3['thermal.nh3_line_' + k], sev = fin(hit.severity, 0.5), m = hit.mechanism;
    if (impactLike(m)) {
      const hole = 5e-4 * Math.min(1, sev);
      if (sev >= 0.3) n.holeIn = Math.max(n.holeIn, hole);
      if (sev >= 0.6) n.holeOut = Math.max(n.holeOut, hole);
      n.stressIn += sev * 0.5; n.stressOut += sev * 0.3;
      return `ammonia line ${k.toUpperCase()}: ${sev >= 0.6 ? 'both walls breached' : sev >= 0.3 ? 'inner wall breached (contained in the annulus)' : 'outer wall dented'}`;
    }
    if (m === 'fire' || m === 'heat' || m === 'thermal') { n.stressOut += 0.3 * sev; if (sev > 0.5) n.stressIn += 0.2 * sev; return `ammonia line ${k.toUpperCase()}: insulation and outer wall heated`; }
    return null;
  }
  // ---------------------------------------------------------------- fire consequences for equipment (10 s)
  // Note: heat dose per item: gas above 70 degC (full damage at 320 degC over 10 min) plus flame involvement ∝ burning fraction of the zone; the source item burns directly. Damage is applied in 0.1 steps through each owner's impl.damage.
  // Note: SMOKE-LAYER: exposure height of an item (m above its room floor; negative = below the ceiling): record-store racks 2.0 m, cable trays and luminaires at the ceiling, mist pump skids 0.5 m, cabinets and machines 1.8 m.
  const ITEM_Z = [[/^store\./, 2.0], [/\.tray$/, -0.3], [/^power\.cable\./, -0.3], [/^lighting\./, -0.1], [/^fire\.mist\./, 0.5], [/^fire\.panel$/, 1.5]];
  function itemZ(id, z) { const Hc = layGeom(z).H; for (const [re, h] of ITEM_Z) if (re.test(id)) return h < 0 ? Hc + h : Math.min(h, Hc); return Math.min(1.8, Hc); }
  function consequences(dt) {
    const F = S.fire;
    const byZone = equipByZone();
    const active = F.list.filter((f) => f.stage !== 'out');
    const zones = new Set(active.map((f) => f.compartment));
    // Note: hot zones keep damaging after the flames are out until the gas cools.
    for (const z of ZLIST) { const c = comp(z.cid); if (Math.max(c.T, c.lay ? c.lay.Tu : 0) - K0 > 70) zones.add(z.cid); }
    let robots = null;
    for (const cid of zones) {
      const c = comp(cid), z = ZBY[cid];
      // Note: SMOKE-LAYER: each item takes the gas temperature at its height (upper layer for tall or ceiling items); robots at 1 m.
      const Tat = (zh) => (c.lay && z ? gasTempAt(cid, zh) : c.T) - K0;
      let Tg = Tat(1);
      const f = active.find((x) => x.compartment === cid);
      const Q = f ? f.heatKW : 0, qmax = f ? f.qmaxKW : 1;
      const involve = z ? 2 * sat(Q / qmax) : 0;
      const ids = (byZone[cid] || []).slice();
      if (f && f.source && ops.equip.get(f.source) && !ids.includes(f.source)) ids.push(f.source);
      for (const id of ids) {
        const src = f && f.source === id;
        Tg = z ? Tat(itemZ(id, z)) : Tg;
        const heat = sat((Tg - 70) / 250);
        const rate = heat + involve + (src ? 4 * sat(Q / 200) : 0);
        if (rate <= 0) continue;
        burnItem(id, (rate * dt) / 600, Tg > 200 || src || involve > 0.05 ? 'fire' : 'heat', f ? f.id : 'hot:' + cid);
      }
      // Note: robots standing in the zone (node area) or within 15 m of an open-volume fire.
      if (!robots) robots = robotsNow();
      Tg = Tat(1);
      const heat1 = sat((Tg - 70) / 250);
      for (const r of robots) {
        if (r.exterior) continue;
        const inZone = z ? r.zone === cid : f && f.pos && r.pos && dist(r.pos, f.pos) < 15;
        if (!inZone) continue;
        const rate = heat1 + involve + (z ? 0 : 2 * sat(Q / 500));
        if (rate > 0) burnItem(r.id, (rate * dt) / 600, 'fire', f ? f.id : 'hot:' + cid);
      }
    }
  }
  function robotsNow() {
    const R = ops.robots;
    if (!R || typeof R.list !== 'function') return [];
    let nodes = null;
    try { nodes = typeof R.nodes === 'function' ? Object.fromEntries(R.nodes().map((n) => [n.id, n])) : {}; } catch (e) { nodes = {}; }
    const out = [];
    try {
      for (const r of R.list()) {
        const n = nodes[r.node] || {};
        let zone = null;
        const txt = [n.area, n.label].filter(Boolean).join(' · ');
        for (const [re, cid] of ZONE_MATCH) if (re.test(txt)) { zone = cid; break; }
        const pos = Number.isFinite(r.arcS) ? posAtS(r.arcS, 10, C.R_FLOOR) : null;
        out.push({ id: r.id, zone, pos, exterior: r.exterior });
      }
    } catch (e) { /* Note: SERVICES absent or mid-restore. */ }
    return out;
  }
  function burnItem(id, add, mech, fireId) {
    const F = S.fire;
    const d0 = fin(F.dose[id], 0), d1 = Math.min(1.2, d0 + add);
    F.dose[id] = d1;
    const steps = Math.floor(d1 * 10 + 1e-9) - Math.floor(d0 * 10 + 1e-9);
    if (steps <= 0) return;
    const e = ops.equip.get(id);
    if (!e || !e.impl || typeof e.impl.damage !== 'function') return;
    for (let i = 0; i < steps; i++) {
      const k = Math.floor(d0 * 10 + 1e-9) + i + 1;
      const hit = { severity: 0.1, mechanism: mech, kind: mech, event: 'fire:' + fireId + ':' + id + ':' + k, t: ops.clock.t };
      try { e.impl.damage(Object.assign(new Number(0.1), hit), hit); } catch (err) { H.error('fire damage ' + id, err); }
    }
  }
  // Note: fire and heat damage for plant equipment whose own damage model ignores those mechanisms (condition of the device state).
  function burnPlant(id, hit) {
    if (hit.mechanism !== 'fire' && hit.mechanism !== 'heat') return null;
    const sev = fin(hit.severity, 0.1);
    const dec = (o) => { if (o && Number.isFinite(o.cond)) { o.cond = Math.max(0, o.cond - sev); return true; } return false; };
    let what = null;
    if (S.ctl[id] && dec(S.ctl[id])) what = 'controller';
    else if (S.pumps[id] && dec(S.pumps[id])) what = 'pump';
    else if (S.eclss[id] && dec(S.eclss[id])) what = 'unit';
    else if (S.hosts[id] && dec(S.hosts[id])) what = 'host';
    else if (S.stores[id] && dec(S.stores[id])) { what = 'battery string'; S.stores[id].T = fin(S.stores[id].T, 22) + 15 * sev * 10; }
    else if (S.bnd[id] && dec(S.bnd[id])) what = 'boundary seal';
    else if (S.gen[id] && dec(S.gen[id])) what = 'generator';
    else if (S.lights[id] && dec(S.lights[id])) what = 'luminaires';
    else if (S.radmon[id] && dec(S.radmon[id])) what = 'monitor';
    else if (/^power\.bus\./.test(id) && dec(S.power.bus[busKey(id)])) what = 'bus';
    else if (/^power\.cb\./.test(id)) { const b = brk(id); b.heat += 5; what = 'breaker'; if (hit.mechanism === 'fire' && b.state === 'closed') tripBreaker(id, 'fire damage to the trip unit wiring'); }
    else if (TRAY_ZONE[id]) { const t = S.fire.trays[id]; t.ins = Math.max(0, t.ins - sev * 2); if (t.ins <= 0.2 && !t.faulted) { t.faulted = true; powerFault(id, { kind: 'short', compartment: TRAY_ZONE[id], fromFire: true }); } what = 'cable tray insulation'; }
    else if (S.nh3[id]) return nh3Damage(id.slice(-1), hit);
    else if (/^fire\.mist\./.test(id)) { const m = S.fire.mist[id.slice(10)]; if (m) m.cond = Math.max(0, fin(m.cond, 1) - sev * 0.3); what = 'mist pump skid'; }
    else if (/^fire\.panel$/.test(id)) { S.fire.panel.cond = Math.max(0, S.fire.panel.cond - sev); what = 'fire panel'; }
    if (!what) return null;
    return `${id}: ${what} ${hit.mechanism} damage (${Math.round(sev * 100)} %)`;
  }
  // ---------------------------------------------------------------- player exposure additions
  function hazardExposure(cid, pos, zh) {
    const a = airOf(cid), V = COMPS[CIDX[cid]].V;
    let soot = a.soot, co = a.coPpm;
    // Note: SMOKE-LAYER: smoke and CO of the layer at head height.
    if (comp(cid).lay && Number.isFinite(zh)) { const h = layerAir(cid, zh); soot = h.soot; co = h.coPpm; }
    const z = ZBY[cid];
    if (V > NEAR_V) { const nf = nearField(cid, pos, 20); soot += nf.soot; co += (1e6 * nf.co * RG * a.T) / Math.max(1, a.P * 1000); }
    // Note: radiant heat from flames in the same compartment (point source, 30 % radiated); average distance in a zone when the position is unknown.
    let rad = 0;
    for (const f of S.fire.list) {
      if (f.compartment !== cid || f.stage === 'out') continue;
      const d = Math.max(0.7, pos && f.pos ? dist(pos, f.pos) : z ? Math.sqrt(z.area) / 2 : 30);
      rad += (0.3 * f.heatKW) / (4 * Math.PI * d * d);
    }
    return { coPpm: co, nh3Ppm: a.nh3Ppm, smoke: odOf(soot), radiantKW: rad };
  }
  // ---------------------------------------------------------------- stations (fire extinguishers, masks, spill kits, patch kits)
  const STATIONS = [];
  const STI = {};
  function buildStations() {
    if (STATIONS.length) return;
    const add = (d) => { STI[d.id] = STATIONS.length; STATIONS.push(d); };
    for (let i = 0; i < C.N_CHUNKS; i++) {
      const s = (i + 0.3) * CL_M, side = i % 2 ? 1 : -1;
      add({ id: 'station.fire.c' + String(i).padStart(2, '0'), kind: 'fire', label: 'Fire station · walkway chunk ' + i, pos: posAtS(s, side * 6.4, C.R_FLOOR), compartment: cellOfS(s), inv: { pba: 1, ffr: 1, ext: 1, kits: 0, patch: 2 } });
    }
    for (const z of ZLIST) if (z.station) add({ id: 'station.fire.' + z.key, kind: 'fire', label: 'Fire station · ' + z.label, pos: z.station, yaw: z.stationYaw, compartment: z.cid, inv: { pba: 2, ffr: 2, ext: 2, kits: 0, patch: 1 } });
    for (let k = 0; k < 6; k++) { const th = C.SPOKE_THETA[k] + 14 / C.GARDEN_RHO0; add({ id: 'station.fire.kiosk_' + L6[k], kind: 'fire', label: 'Fire station · garden kiosk ' + L6[k].toUpperCase(), pos: [C.GARDEN_RHO0 * Math.cos(th), 14, C.GARDEN_RHO0 * Math.sin(th)], compartment: 'atm.garden', inv: { pba: 1, ffr: 1, ext: 1, kits: 0, patch: 1 } }); }
    const sp = segMidS(3) - 20;
    add({ id: 'station.spill.de', kind: 'spill', label: 'Spill-response locker (sector 4, spokes D–E)', pos: posAtS(sp, 12, C.R_FLOOR), compartment: cellOfS(sp), inv: { pba: 4, ffr: 0, ext: 0, kits: 2, patch: 0 } });
  }
  // Note: patch kits (research operations §1/§3) are consumed by DMG's H.ops.damage.patch() from S.player.carry.patch_kit.
  const ITEM_KEY = { pba: 'pba', ffr: 'ffr', extinguisher: 'ext', spill_kit: 'kits', patch_kit: 'patch' };
  function stationTake(id, item, ctx) {
    const d = STATIONS[STI[id]], st = S.stations[id];
    if (!d || !st) return { ok: false, reason: 'no station ' + id };
    const k = ITEM_KEY[item];
    if (!k) return { ok: false, reason: 'unknown item ' + item };
    const pos = ctx && ctx.pos ? ctx.pos : playerPos();
    if (pos && dist(pos, d.pos) > 3) return { ok: false, reason: 'station out of reach (' + dist(pos, d.pos).toFixed(1) + ' m, max 3 m)' };
    if (!pos && !(ctx && ctx.force)) { const pc = playerComp(); if (pc !== d.compartment) return { ok: false, reason: 'not at the station' }; }
    if (!(st[k] > 0)) return { ok: false, reason: 'none left at ' + id };
    st[k]--;
    S.player.carry[item] = (S.player.carry[item] || 0) + 1;
    return { ok: true, left: st[k] };
  }
  function wearMask(kind) {
    const pl = S.player;
    if (kind !== 'pba' && kind !== 'ffr') return { ok: false, reason: 'unknown mask ' + kind };
    const m = pl.mask;
    if (m.kind === kind && m.remainingS > 0) { m.worn = true; return { ok: true, remainingS: m.remainingS }; }
    if (!(pl.carry[kind] > 0)) return { ok: false, reason: 'no ' + kind.toUpperCase() + ' carried' };
    pl.carry[kind]--;
    pl.mask = { worn: true, kind, remainingS: MASK_S[kind] };
    return { ok: true, remainingS: MASK_S[kind] };
  }
  // Note: portable water-mist extinguisher (6 L, about 50 s of discharge, 3-4 m throw): each call is one burst of ctx.durationS (default 10 s) from the unit in hand.
  const EXT_S = 50, EXT_KGPS = 6 / 50;
  function extState() {
    const pl = S.player;
    if (!finiteN(pl.extAgent)) pl.extAgent = 0;
    if (pl.extAgent <= 0 && pl.carry.extinguisher > 0) pl.extAgent = EXT_S;
    return pl;
  }
  function extinguish(id, method, ctx) {
    ctx = ctx || {};
    const f = S.fire.list.find((x) => x.id === id);
    if (!f) return { ok: false, reason: 'no fire ' + id };
    if (f.stage === 'out') return { ok: false, reason: 'fire is out' };
    if ((method || 'extinguisher') !== 'extinguisher') return { ok: false, reason: 'unsupported method ' + method };
    const pos = ctx.pos || playerPos();
    if (!f.pos) return { ok: false, reason: 'fire position unknown' };
    if (!pos) return { ok: false, reason: 'no position' };
    const d = dist(pos, f.pos);
    if (d > 5) return { ok: false, reason: 'too far (' + d.toFixed(1) + ' m, the spray reaches about 4 m)' };
    const pl = extState();
    if (!(pl.carry.extinguisher > 0) || !(pl.extAgent > 0)) return { ok: false, reason: 'no extinguisher carried' };
    const use = Math.min(Math.max(1, fin(+ctx.durationS, 10)), pl.extAgent);
    pl.extAgent -= use;
    let spent = false;
    if (pl.extAgent <= 0.01) { pl.extAgent = 0; pl.carry.extinguisher = Math.max(0, pl.carry.extinguisher - 1); spent = true; }
    // Note: delivery falls off beyond 3 m and when the spray is not aimed at the seat of the fire.
    let eff = 1 - sat((d - 3) / 2);
    if (Array.isArray(ctx.dir) && ctx.dir.length >= 3) {
      const v = [f.pos[0] - pos[0], f.pos[1] - pos[1], f.pos[2] - pos[2]], n = Math.hypot(v[0], v[1], v[2]) || 1, m = Math.hypot(ctx.dir[0], ctx.dir[1], ctx.dir[2]) || 1;
      const cos = (v[0] * ctx.dir[0] + v[1] * ctx.dir[1] + v[2] * ctx.dir[2]) / (n * m);
      eff *= sat((cos - 0.6) / 0.3);
    }
    // Note: water absorbs about 2.6 MJ/kg (heating and evaporation, 70 % used): ~220 kW while it reaches the fire; flames go out when that exceeds ~35 % of the heat release (the share feeding back to the fuel).
    const pAbs = EXT_KGPS * 2.6e3 * 0.7 * eff, qCrit = pAbs / 0.35;
    const before = f.heatKW;
    if (f.stage === 'smoulder') f.heatKW = eff > 0.3 ? f.heatKW * Math.exp(-use / 4) : f.heatKW;
    else if (f.heatKW < qCrit) f.heatKW *= Math.exp((-use * (1 - f.heatKW / qCrit)) / 2);
    else f.heatKW = Math.max(0, f.heatKW - pAbs * 0.5 * (use / 10));
    if (eff > 0.3) f.wetUntil = Math.max(fin(f.wetUntil, 0), ops.clock.t + 6 * use);
    const out = f.heatKW < (f.stage === 'smoulder' ? 0.3 : 3);
    if (out) { f.heatKW = 0; f.stage = 'out'; f.tOut = ops.clock.t; f.intensity = 0; }
    else f.intensity = sat(Math.sqrt(f.heatKW / 3000));
    if (before - f.heatKW > 0.5 || out) f.suppression = 'extinguisher';
    const c = comp(f.compartment);
    const kg = EXT_KGPS * use;
    c.n[3] += (kg * 0.5 * eff) / MW[3];
    S.water.ledger.fireLost += kg;
    H.events.emit('ops-fire', { id: f.id, stage: f.stage, compartment: f.compartment });
    return { ok: true, knockedKW: before - f.heatKW, stage: f.stage, durationS: use, spent, remainingS: pl.extAgent, effectiveness: +eff.toFixed(2) };
  }

  // ================================================================ DAMAGE (FLIGHT hits and SERVICES-style calls)
  const CABLE_CIRCUIT = { 'power.cable.s4.hull': 'power.circuit.s4.hull', 'power.cable.s6.hull': 'power.circuit.s6.hull' };
  // Note: hit = {mechanism: impact|puncture|short|brownout|dose|heat|radiation|thermal|transient, kind, severity 0..1(+), energyJ, zone, t, hits, doseGy}; also accepts (severity, info).
  function applyDamage(id, hit, info) {
    // Note: FLIGHT passes a Number object carrying the hit fields; SERVICES-style callers pass (severity, info).
    if (typeof hit === 'number' || hit instanceof Number) { const sv = +hit; hit = Object.assign({}, hit instanceof Number ? Object.assign({}, hit) : {}, info || {}); if (!Number.isFinite(hit.severity)) hit.severity = sv; }
    hit = hit || {};
    const d = REG.get(id);
    if (!d) return { effect: 'no plant item ' + id };
    const sev = fin(hit.severity, 0.5), mech = hit.mechanism || hit.kind || 'impact';
    S.damageLog.push({ t: ops.clock.t, id, mech, sev: +sev.toFixed(3), event: hit.event || null });
    if (S.damageLog.length > 200) S.damageLog.shift();
    let eff = null;
    try { eff = d.damage ? d.damage(Object.assign({}, hit, { severity: sev, mechanism: mech })) : null; } catch (e) { H.error('plant damage ' + id, e); }
    // Note: HAZ-SIM: fire and heat reach every plant item through its device condition when its own model ignores them.
    if (!eff && (mech === 'fire' || mech === 'heat')) { try { eff = burnPlant(id, Object.assign({}, hit, { severity: sev, mechanism: mech })); } catch (e) { H.error('plant fire damage ' + id, e); } }
    const text = eff || 'no effect';
    return { effect: text, destroyed: sev >= 1 };
  }
  // Note: DMG-SIM mechanisms (blunt impact, burst fragments, overpressure blast, hypervelocity) act like debris impact on plant items.
  const impactLike = (m) => m === 'impact' || m === 'puncture' || m === 'debris' || m === 'blunt' || m === 'burst-fragment' || m === 'overpressure' || m === 'hypervelocity';

  // ================================================================ equipment registration
  const HOSTS = {
    'ctl.thermal': { sector: 3, room: 'Machine Hall 1', label: 'Thermal plant supervisory controller', alt: 'net.spoke.D' },
    'ctl.power': { sector: 3, room: 'Switchgear & Storage', label: 'Power management controller', extra: 'PWR_CTL', alt: 'net.spoke.D' },
    'ctl.lifesupport': { sector: 4, room: 'ECLSS-A · Air Revitalization', label: 'Life support supervisory controller', alt: 'net.spoke.E' },
    'ctl.water': { sector: 4, room: 'Water Recovery', label: 'Water plant supervisory controller', alt: 'net.spoke.E' },
    'ctl.garden': { sector: 2, room: 'Grow Hall A · LED CONTROL', label: 'Garden care supervisory controller', alt: 'net.garden' },
    'ctl.lighting': { sector: 3, room: 'Switchgear & Storage', label: 'Lighting supervisory controller', alt: 'net.spoke.D' },
  };
  function registerAll() {
    // ---- buses, main feeders, tie feeders
    for (const b of BUSES) {
      ensureCircuit(b, 'main');
      ensureCircuit(b, 'tie');
      addDev(busId(b), {
        label: 'Bus ' + b, code: 'PWR_BUS', sector: BUS_SECTOR[b], subsystem: 'power', host: 'ctl.power', groups: ['power.buses'], area: 'Switchgear & Storage',
        obs: { voltage: () => (S.power.bus[b].on ? V_NOM - 0.02 * S.power.bus[b].kW - (S.power.mode === 'SHED' ? 300 : 0) : 0), load: () => S.power.bus[b].kW, energised: () => S.power.bus[b].on },
        calls: { assign_circuit: (a, o) => assignCircuit(b, a, o) },
        damage: (hit) => { if (impactLike(hit.mechanism) && hit.severity >= 1) { S.power.bus[b].cond = 0; return 'bus ' + b + ' destroyed'; } return null; },
      });
    }
    // ---- sector machinery and habitat utilities (actual running equipment; no demand for absent occupants)
    const AUX = { s1: [350, 2, 'data hall A, galley, Operations Centre'], s2: [300, 3, 'labs and observatory'], s3: [250, 2, 'aquaponics, freezers, seed vault'], s4: [600, 1, 'power conditioning and machinery'], s5: [250, 2, 'life-support auxiliaries'], s6: [300, 3, 'fabrication and cargo (idle)'], garden: [120, 2, 'specimen domes (HEPA, negative pressure)'], spokes: [80, 3, 'spoke services'] };
    for (const [b, [kW, pr]] of Object.entries(AUX)) attachLoad('plant.aux.' + b, { bus: b, circuit: 'aux', kW, priority: pr });
    // ---- generation and storage
    for (let k = 0; k < 6; k++) {
      const id = 'power.pv.s' + (k + 1);
      addDev(id, {
        label: 'PV drum section ' + (k + 1), code: 'PWR_GEN', sector: k, subsystem: 'power', host: 'ctl.power', groups: ['power.pv'], exposure: 'ext.ring.s' + (k + 1),
        exposureInfo: { area: 6700, shield: 0, hardJ: 5e7 },
        obs: { output: () => S.gen[id].out, condition: () => S.gen[id].cond * 100, reactant: () => null }, settings: { mode: { get: () => 'auto', set: () => ({ note: 'PV has no source selection' }) } },
        damage: (hit) => {
          const g = S.gen[id];
          if (impactLike(hit.mechanism)) { const lost = Math.min(g.cond, hit.severity >= 1 ? g.cond : 0.02 + 0.2 * hit.severity); g.cond -= lost; return `PV section ${k}: ${Math.round(lost * 100)} % of strings open (cells cracked)`; }
          if (hit.mechanism === 'dose' || hit.mechanism === 'radiation') { const lost = Math.min(0.05, 0.002 * fin(hit.doseGy, hit.severity * 10)); g.cond = Math.max(0, g.cond - lost); return `PV section ${k}: ${(lost * 100).toFixed(1)} % degradation`; }
          // Note: VAL-THERMAL: cells in the spot reach T = ((α − η)·q/((εf + εb)·σ))^¼ (α 0.9, η 0.28, ε 0.85 + 0.8, spot + 1 sun); array qualification tops out near 150 degC, interconnects and adhesives fail toward 250 degC.
          if ((hit.mechanism === 'heat' || hit.mechanism === 'thermal') && !hit.live && fin(hit.fluxWm2, 0) > 0) {
            const q = fin(hit.fluxWm2, 0) + 1361, T = Math.pow((0.62 * q) / (1.65 * SIGMA), 0.25) - K0;
            const inSpot = Math.min(1, fin(hit.heatJ, 0) / (fin(hit.fluxWm2, 1) * Math.max(1, fin(hit.durationS, 1)) * 6700));
            const lost = Math.min(g.cond, inSpot * sat((T - 150) / 100));
            if (lost <= 1e-4) return `PV section ${k}: spot cells at ~${Math.round(T)} degC, within qualification (no lasting loss)`;
            g.cond -= lost; return `PV section ${k}: ${(lost * 100).toFixed(1)} % of cells overheated (~${Math.round(T)} degC in the spot)`;
          }
          return null;
        },
      });
    }
    addDev('power.fuel_cell', {
      label: 'Regenerative fuel cell', code: ['PWR_GEN', 'GEN_DRV'], sector: 3, subsystem: 'power', host: 'ctl.power', area: 'Power Conditioning',
      obs: { output: () => S.gen['power.fuel_cell'].out, condition: () => S.gen['power.fuel_cell'].cond * 100, reactant: () => S.gen['power.fuel_cell'].reactant * 100, running: () => S.gen['power.fuel_cell'].run > 0.5 },
      settings: { mode: { get: () => S.gen['power.fuel_cell'].mode, set: (v) => { S.gen['power.fuel_cell'].mode = v; } }, run_request: { get: () => !!S.gen['power.fuel_cell'].runReq, set: (v) => { S.gen['power.fuel_cell'].runReq = !!v; } } },
    });
    // Note: C12-PLANT-E: priority contactor panel and bus metering of power management (SHED_CTR primitive).
    addDev('power.load_shed', {
      label: 'Load-shedding contactor panel', code: 'SHED_CTR', sector: 3, subsystem: 'power', host: 'ctl.power', area: 'Switchgear & Storage', room: 'Switchgear & Storage', groups: ['power.management'],
      obs: {
        state: () => S.power.shedFrom, supply_capacity: () => fin(S.power.capKW, 0), pv_output: () => S.power.pvKW, storage_charge: () => socFrac() * 100, irradiance: () => S.power.sun * 100,
        demand_p1: () => (S.power.dem ? S.power.dem[1] : 0), demand_p2: () => (S.power.dem ? S.power.dem[2] : 0), demand_p3: () => (S.power.dem ? S.power.dem[3] : 0), demand_p4: () => (S.power.dem ? S.power.dem[4] : 0),
      },
      settings: { shed_from: { get: () => fin(S.power.shedReq, 5), set: (v) => { S.power.shedReq = clamp(Math.round(fin(+v, 5)), 1, 5); } } },
    });
    for (const sid of ['power.store_a', 'power.store_b']) {
      addDev(sid, {
        label: 'Battery string ' + sid.slice(-1).toUpperCase(), code: 'PWR_STORE', sector: 3, subsystem: 'power', host: 'ctl.power', groups: ['power.stores'], area: 'Switchgear & Storage',
        obs: { charge: () => (100 * S.stores[sid].kWh) / STORE_KWH, power: () => S.stores[sid].kw, energy: () => S.stores[sid].kWh },
        settings: { charge_limit: { get: () => S.stores[sid].charge_limit, set: (v) => { S.stores[sid].charge_limit = v; } }, priority: { get: () => S.stores[sid].priority, set: (v) => { S.stores[sid].priority = v; } } },
      });
    }
    // ---- cables (incident feeder)
    for (const [cab, cid] of Object.entries(CABLE_CIRCUIT)) {
      const k = +cab.match(/s(\d)/)[1] - 1;
      addDev(cab, {
        label: 'Hull service feeder ' + (k + 1), code: 'PWR_CABLE', sector: k, subsystem: 'power', host: 'ctl.power', exposure: 'ext.ring.s' + (k + 1), exposureInfo: { area: 4, shield: 0.5, hardJ: 4e4 },
        obs: { condition: () => (S.cables[cid] && S.cables[cid].severed ? 0 : 100 * (S.cables[cid] ? S.cables[cid].cond : 1)), insulation: () => 100 * (S.cables[cid] ? S.cables[cid].ins : 1), fault: () => !!(S.cables[cid] && S.cables[cid].fault) },
        damage: (hit) => {
          const c = (S.cables[cid] = S.cables[cid] || { cond: 1, ins: 1 });
          if (hit.mechanism === 'short' || hit.mechanism === 'transient' || hit.kind === 'transient') return powerFault(cab, { kind: 'transient' }).effect;
          if (!impactLike(hit.mechanism)) return null;
          c.ins = Math.max(0, c.ins - 0.3 * hit.severity);
          if (hit.severity >= 1) { c.severed = true; c.cond = 0; return powerFault(cab, { kind: 'short', persistent: false }).effect + '; conductor severed'; }
          if (hit.severity >= 0.7) return powerFault(cab, { kind: 'short', persistent: true }).effect + '; insulation breached (persistent fault)';
          if (hit.severity >= 0.3) return powerFault(cab, { kind: 'flashover' }).effect + '; transient flashover';
          return 'insulation abraded';
        },
      });
      ensureCircuit('s' + (k + 1), 'hull');
      S.cables[cid] = S.cables[cid] || { cond: 1, ins: 1 };
    }
    // ---- host controllers
    for (const [id, h] of Object.entries(HOSTS)) {
      const codes = h.extra ? ['CTL_HOST', h.extra, 'CLK_SENSOR'] : ['CTL_HOST', 'CLK_SENSOR'];
      const d = {
        label: h.label, code: codes, sector: h.sector, room: h.room, subsystem: id.slice(4), groups: ['ctl.hosts'],
        power: { bus: 's' + (h.sector + 1), circuit: 'control', kW: 3, priority: 1, rideMs: 1e9 },
        alive: () => S.hosts[id].cond > 0 && (REG.get(id).load.powered() || S.hosts[id].ups > 0),
        obs: { status: () => (S.hosts[id].cond <= 0 ? 'down' : REG.get(id).load.powered() ? 'running' : S.hosts[id].ups > 0 ? 'ups' : 'down'), ups: () => S.hosts[id].ups * 100, ship_hour: () => ops.clock.shipHour(), ship_day: () => ops.clock.dayIndex() },
      };
      if (h.extra === 'PWR_CTL') {
        Object.assign(d.obs, { mode: () => S.power.mode, generation: () => S.power.pvKW + S.power.fcKW, load: () => S.power.loadKW, shed_level: () => Math.min(4, S.power.shedFrom - 1) });
        d.settings = { shed_soc: { get: () => S.ctlPower.shed_soc, set: (v) => { S.ctlPower.shed_soc = v; } }, fc_mode: { get: () => S.ctlPower.fc_mode, set: (v) => { S.ctlPower.fc_mode = v; } } };
      }
      addDev(id, d);
    }
    // ---- thermal
    // Note: degraded when the controller has several direct uplink edges and only some of them are usable.
    function ctlLinkStatus(cid, node) {
      if (!ops.net.reachable(cid, node)) return 'down';
      const direct = ops.net.at(cid).filter((e) => e.kind === 'data' && (e.a === node || e.b === node));
      return direct.length > 1 && direct.some((e) => !ops.net.usable(e)) ? 'degraded' : 'up';
    }
    for (const k of Object.keys(LOOPS)) {
      const Lp = LOOPS[k], cid = 'thermal.controller_' + k;
      addDev(cid, {
        label: 'Thermal controller ' + k.toUpperCase(), code: 'THM_CTL', sector: Lp.sector, room: Lp.room, subsystem: 'thermal', host: 'ctl.thermal', groups: ['thermal.controllers'], docTerminal: 'doc.thermal',
        power: { bus: 's' + (Lp.sector + 1), circuit: 'thermal', kW: 0.4, priority: 1, rideMs: k === 'b' ? 5 : 200, heatLoop: null, onRestart: () => controllerRestart(cid) },
        alive: () => S.ctl[cid].cond > 0 && REG.get(cid).load.powered() && ops.clock.t >= (S.ctl[cid].bootUntil || 0),
        obs: { link_status: () => ctlLinkStatus(cid, 'net.sector.' + (Lp.sector + 1)), config_source: () => S.ctl[cid].config_source, tripped: () => S.thermal[k].tripped, bypass: () => S.thermal[k].bypass * 100 },
        settings: {
          pump_speed: { get: () => S.ctl[cid].pump_speed, set: (v) => editCtl(cid, 'pump_speed', v) },
          setpoint: { get: () => S.ctl[cid].setpoint, set: (v) => editCtl(cid, 'setpoint', v) },
          high_temp_trip: { get: () => S.ctl[cid].high_temp_trip, set: (v) => editCtl(cid, 'high_temp_trip', v) },
          trip_enabled: { get: () => S.ctl[cid].trip_enabled, set: (v) => editCtl(cid, 'trip_enabled', !!v) },
          mode: { get: () => S.ctl[cid].mode, set: (v) => { if (v === 'default') factoryRegisters(S.ctl[cid]); else S.ctl[cid].mode = v; } },
        },
        calls: {
          restore_configuration: (a, o, ctx) => {
            const rid = refId(a.source);
            const r = rid && ops.records.get(rid);
            if (!r) { reject(o, 'E-THM-0204', 'no record ' + (rid || '(none)')); return; }
            const tgt = r.target || {};
            if ((r.type && r.type !== 'THM_CFG') || (tgt.code && tgt.code !== 'THM_CTL') || (tgt.version && tgt.version !== 1)) { reject(o, 'E-THM-0204', rid + ' targets ' + (tgt.code || r.type) + ' v' + (tgt.version || '?')); return; }
            if (!ops.records.available(rid)) { reject(o, 'E-THM-0204', rid + ' has no readable copy'); return; }
            const from = ctx && ctx.host ? ctx.host : ctx && ctx.terminal && ops.term.get(ctx.terminal) ? ops.term.get(ctx.terminal).node : null;
            startJob(o, 'cfg_xfer', { dev: cid, record: rid, data: JSON.parse(JSON.stringify(r.data || {})), from });
          },
          reset_trip: (a, o) => { setInterlock(k, false); ops.op.update(o, { status: 'done', note: 'interlock contactor closed (the loop program opens it again while its trip condition holds)' }); },
        },
        damage: (hit) => { if (hit.mechanism === 'brownout' || hit.mechanism === 'transient' || hit.mechanism === 'short' || hit.mechanism === 'dose' || hit.mechanism === 'radiation') { controllerRestart(cid); return cid + ' restarted on default configuration'; } return null; },
        inspect: () => ({ restart: S.ctl[cid].restarts ? 'restarts recorded: ' + S.ctl[cid].restarts : null }),
      });
      addDev('thermal.loop_' + k, {
        label: Lp.label, code: 'THM_LOOP', sector: Lp.sector, room: Lp.room, subsystem: 'thermal', host: 'ctl.thermal', groups: ['thermal.loops'], docTerminal: 'doc.thermal',
        power: { bus: 's' + (Lp.sector + 1), circuit: 'thermal', kW: 0.1, priority: 1, heatLoop: null },
        alive: () => REG.get('thermal.loop_' + k).load.powered(),
        obs: { flow: () => S.thermal[k].flow, outlet_temperature: () => S.thermal[k].Tr, inlet_temperature: () => S.thermal[k].Ts, coolant_mass: () => S.thermal[k].coolant, heat_load: () => S.thermal[k].Q, rejection: () => S.thermal[k].qRad },
        calls: { fill: (a, o) => { const kg = ops.isQty(a.mass) ? ops.qtyIn(a.mass, 'kg') : fin(+a.mass, NaN); if (!(kg > 0)) { reject(o, 'E-THM-0202', 'mass must be positive'); return; } startJob(o, 'fill', { loop: k, left: kg, want: kg }); } },
      });
      addDev('thermal.exchanger_' + k, {
        label: 'Interface heat exchanger ' + k.toUpperCase(), code: 'THM_HX', sector: Lp.sector, room: Lp.room, subsystem: 'thermal', host: 'ctl.thermal', groups: ['thermal.exchangers'], docTerminal: 'doc.thermal',
        sensorAlive: () => REG.get('thermal.loop_' + k).load.powered(), alive: () => true,
        obs: {
          effectiveness: () => 100 * S.hx[k].cond * (1 - Math.exp(-3 * Math.max(0.01, S.pumps['thermal.pump_' + k].actual))),
          condition: () => 100 * S.hx[k].cond,
          approach: () => { let n = 0, sum = 0; for (const [id, T] of THERM) if (T.loop === k) { n++; sum += S.thermalDev[id].T - S.thermal[k].Ts; } return n ? sum / n : 0; },
        },
      });
      const pid = 'thermal.pump_' + k;
      addDev(pid, pumpDef(pid, { label: 'Loop ' + k.toUpperCase() + ' pump', sector: Lp.sector, room: Lp.room, subsystem: 'thermal', host: 'ctl.thermal', bus: 's' + (Lp.sector + 1), circuit: 'thermal', kW: Lp.pumpKW, groups: ['thermal.pumps'], flow: () => S.thermal[k].flow }));
      registerLoopIO(k, Lp, cid, pid);
      const rid = 'thermal.radiator_' + k;
      addDev(rid, {
        label: 'Radiator panel set ' + k.toUpperCase(), code: 'THM_RAD', sector: +Lp.exposure.slice(-1) - 1, subsystem: 'thermal', host: 'ctl.thermal', groups: ['thermal.radiators'], exposure: Lp.exposure, docTerminal: 'doc.thermal',
        exposureInfo: { area: Lp.area, shield: 0, hardJ: k === 'b' ? 4e5 : 4e7, liveHeat: true },
        sensorAlive: () => REG.get('thermal.loop_' + k).load.powered(),
        alive: () => true,
        obs: { condition: () => S.radiators[rid].cond * 100, area: () => Lp.area * S.radiators[rid].cond, rejection: () => S.thermal[k].qRad, panel_temperature: () => S.radiators[rid].Tp },
        damage: (hit) => {
          const r = S.radiators[rid];
          // Note: VAL-THERMAL: concentrated light on a radiator (white coating, α_s ≈ 0.2) is absorbed into the coolant while it lasts (FLIGHT live exposure calls every 10 s).
          if (hit.live && (hit.mechanism === 'heat' || hit.mechanism === 'thermal')) { r.solarW = 0.2 * fin(hit.fluxWm2, 0) * Math.min(Lp.area * r.cond, fin(hit.areaM2, 0)); r.solarUntil = ops.clock.t + 15; return null; }
          if (!impactLike(hit.mechanism)) { if (hit.mechanism === 'heat' || hit.mechanism === 'thermal') return 'panel heated by concentrated light (absorbed into the loop while lit), no lasting damage'; return null; }
          const iso = hit.severity >= 1 ? r.cond : Math.min(r.cond, 0.2 + 0.5 * hit.severity);
          const lossFrac = hit.severity >= 1 ? 0.5 : 0.1 + 0.3 * hit.severity;
          r.cond = Math.max(0, r.cond - iso);
          r.leakLeft = (r.leakLeft || 0) + lossFrac * Lp.mass; r.leak = (r.leakLeft) / 120;
          r.punctures = (r.punctures || 0) + fin(hit.hits, 1);
          return `radiator ${k.toUpperCase()} punctured: ${Math.round(iso * 100)} % of sections isolated by excess-flow fuses, ~${Math.round(lossFrac * 100)} % coolant venting`;
        },
      });
    }
    // Note: G8: declared loop assembly (controller regulates loop; pump, exchanger and radiator belong to it); read-only views derive loop membership from this, never from ids.
    for (const k of Object.keys(LOOPS)) {
      const lid = 'thermal.loop_' + k, cid = 'thermal.controller_' + k;
      const le = ops.equip.get(lid), ce = ops.equip.get(cid);
      if (le) le.relations = { controller: cid, members: [cid, 'thermal.pump_' + k, 'thermal.exchanger_' + k, 'thermal.radiator_' + k] };
      if (ce) ce.relations = { regulates: lid };
    }
    // Note: the controller B control path runs only through the exterior service connection (contract §7).
    // ---- atmosphere: compartments (sensor posts), ECLSS, stores
    for (const c of COMPS) {
      const sec = c.sector;
      addDev(c.id, {
        label: c.label, code: 'ATM_MON', sector: sec === 'garden' ? 'garden' : sec, subsystem: 'lifesupport', host: 'ctl.lifesupport', groups: c.lk ? ['atm.compartments'] : ['atm.compartments', 'atm.leak_monitored'],
        power: { bus: sec === 'garden' ? 'garden' : 's' + (sec + 1), circuit: 'eclss', kW: 0.2, priority: 1 },
        alive: () => REG.get(c.id).load.powered(),
        obs: { pressure: () => cP(comp(c.id)), o2: () => (100 * pp(comp(c.id), 1)) / cP(comp(c.id)), ppo2: () => pp(comp(c.id), 1), co2: () => pp(comp(c.id), 2), humidity: () => (100 * pp(comp(c.id), 3)) / psat(comp(c.id).T - K0), temperature: () => comp(c.id).T - K0, dose_rate: () => doseRate(c.id), co: () => airOf(c.id).coPpm, nh3: () => airOf(c.id).nh3Ppm, smoke: () => odOf(airOf(c.id).soot), pressure_rate: () => fin(comp(c.id).dpdt, 0) },
        settings: { leak_alarm: { get: () => !!comp(c.id).leakAlarm, set: (v) => { setLeakAlarm(c.id, !!v); } } },
        exposure: /^atm\.ring\.s|^atm\.lobby_/.test(c.id) ? 'ext.ring.s' + (sec + 1) : /^atm\.spoke_/.test(c.id) ? 'ext.spoke.' + c.id.slice(-1) : undefined,
        exposureInfo: /^atm\.ring\.s|^atm\.lobby_/.test(c.id) ? { area: 2e5, shield: 0.2, hardJ: 1e9 } : /^atm\.spoke_/.test(c.id) ? { area: 1.1e5, shield: 0, hardJ: 1e9 } : undefined,
        damage: (hit) => {
          const s = comp(c.id);
          // Note: VAL-THERMAL: mispointed mirror light is ring light sent elsewhere, so the compartment gets no net heat (only the spot moves).
          if ((hit.mechanism === 'heat' || hit.mechanism === 'thermal') && hit.redirectedLight) return null;
          if (hit.mechanism === 'heat' || hit.mechanism === 'thermal') { const dT = 3 * Math.min(2, hit.severity); s.T += dT; return `${c.label}: air warmed ${dT.toFixed(1)} K by hull heating`; }
          if (!impactLike(hit.mechanism)) return null;
          const a = 1e-4 * Math.max(1, fin(hit.hits, 1)) * Math.max(0.05, hit.severity) * (1 - 0.8 * (S.optics['optics.shutters_s' + (sec + 1)] ? S.optics['optics.shutters_s' + (sec + 1)].delivered : 0));
          s.breach += a;
          return `glazing cells punctured in ${c.label}: leak area ${(a * 1e4).toFixed(1)} cm²`;
        },
      });
    }
    for (const [id, E] of Object.entries(ECLSS)) {
      const c = COMPS[CIDX[E.comp]];
      addDev(id, {
        label: id === 'lss.eclss_a' ? 'ECLSS-A (primary)' : 'ECLSS-B (backup, Home Core)', code: 'ATM_CTL', sector: c.sector, room: id === 'lss.eclss_a' ? 'ECLSS-A · Air Revitalization' : 'Home Core · Haven A', subsystem: 'lifesupport', host: 'ctl.lifesupport', groups: ['lss.units'], docTerminal: 'doc.lifesupport',
        power: { bus: 's' + (c.sector + 1), circuit: 'eclss', kW: E.kW, priority: 1 },
        alive: () => S.eclss[id].cond > 0 && REG.get(id).load.powered(),
        obs: {
          pressure: () => S.eclss[id].P, o2: () => S.eclss[id].o2 * 100, co2: () => S.eclss[id].co2, humidity: () => S.eclss[id].rh * 100, temperature: () => S.eclss[id].T, processing: () => S.eclss[id].processing,
          dry_pressure_ref: () => fin(S.eclss[id].dryRef, S.eclss[id].P), ppo2_ref: () => fin(S.eclss[id].ppo2Ref, S.eclss[id].P * S.eclss[id].o2),
          garden_dry_pressure_ref: () => (S.eclss[id].g ? S.eclss[id].g.dryRef : null), garden_ppo2_ref: () => (S.eclss[id].g ? S.eclss[id].g.ppo2Ref : null), garden_co2: () => (S.eclss[id].g ? S.eclss[id].g.co2 : null), garden_humidity: () => (S.eclss[id].g ? S.eclss[id].g.rh * 100 : null),
        },
        settings: {
          run_request: { get: () => !!eclssReq(S.eclss[id]).run, set: (v) => { eclssReq(S.eclss[id]).run = !!v; } },
          o2_setpoint: { get: () => S.eclss[id].o2_setpoint, set: (v) => { S.eclss[id].o2_setpoint = v; } },
          pressure_setpoint: { get: () => S.eclss[id].pressure_setpoint, set: (v) => { S.eclss[id].pressure_setpoint = v; } },
          fan_speed: { get: () => S.eclss[id].fan_speed, set: (v) => { S.eclss[id].fan_speed = v; } },
          unit_mode: { get: () => S.eclss[id].mode, set: (v) => { S.eclss[id].mode = v; } },
          n2_makeup: { get: () => S.eclss[id].st.n2 !== false, set: (v) => { S.eclss[id].st.n2 = !!v; } },
          o2_makeup: { get: () => S.eclss[id].st.o2 !== false, set: (v) => { S.eclss[id].st.o2 = !!v; } },
          co2_removal: { get: () => S.eclss[id].st.co2 !== false, set: (v) => { S.eclss[id].st.co2 = !!v; } },
          humidity_control: { get: () => S.eclss[id].st.h2o !== false, set: (v) => { S.eclss[id].st.h2o = !!v; } },
          vent_interlock: { get: () => S.eclss[id].vent_interlock !== false, set: (v) => { S.eclss[id].vent_interlock = !!v; } },
        },
        calls: {
          // Note: C12-PLANT-A: entry points of the installed isolate_sector / restore_sector / vent_zone / repress_zone procedures.
          isolate_sector: (a, o) => sectorEntry(a.sector, true, o),
          restore_sector: (a, o) => sectorEntry(a.sector, false, o),
          vent_module: (a, o) => { const z = ZLIST.find((x) => x.key === a.module); if (!z) { reject(o, 'E-FIR-1010', 'unknown module ' + a.module); return; } aEntry(o, 'plant.vent_zone', { unit: id, zone: z.cid, door: z.door, damper: z.vent, valve: z.hullvent, valve_drv: z.hullvent }, 'E-FIR-1010'); },
          repress_module: (a, o) => { const z = ZLIST.find((x) => x.key === a.module); if (!z) { reject(o, 'E-FIR-1010', 'unknown module ' + a.module); return; } aEntry(o, 'plant.repress_zone', { det: 'fire.det.' + zoneKey(z.cid), valve: z.hullvent, valve_drv: z.hullvent, damper: z.vent, damper_drv: z.vent }, 'E-FIR-1010'); },
        },
      });
      eclssStageDevices(id, E, c);
    }
    for (const [id, st] of Object.entries({ 'lss.n2_store': 'Nitrogen makeup store (NH3 cracked / LN2)', 'lss.o2_store': 'Oxygen store (LOX)', 'lss.co2_bank': 'Carbon bank (liquid CO2)', 'thermal.coolant_reserve': 'Coolant reserve tank (glycol-water)' })) {
      addDev(id, {
        label: st, code: 'ATM_STORE', sector: id.startsWith('thermal') ? 3 : 4, room: id === 'lss.o2_store' ? 'ECLSS-A · Air Revitalization' : undefined, subsystem: 'lifesupport', host: 'ctl.lifesupport', groups: ['lss.stores'], power: { bus: 's5', circuit: 'eclss', kW: 1, priority: 2 }, alive: () => REG.get(id).load.powered(), obs: { inventory: () => S.stores2[id].kg, level: () => (100 * S.stores2[id].kg) / S.stores2[id].cap },
        // Note: HAZ-SIM: a breached LOX store boils off into the ECLSS-A hall (oxygen enrichment, fire risk) until it is empty.
        damage: id === 'lss.o2_store' ? (hit) => { if (!(impactLike(hit.mechanism) || hit.mechanism === 'overpressure' || hit.mechanism === 'fire')) return null; const L = S.fire.o2leak['lss.o2_store']; L.kgps = Math.min(2, L.kgps + 0.4 * hit.severity); return 'LOX store breached: oxygen boil-off ' + L.kgps.toFixed(2) + ' kg/s into ECLSS-A'; } : undefined,
      });
    }
    // ---- boundaries (parts, gate aggregates)
    for (const b of BNDS) {
      const bus = b.sector === 'garden' ? 'garden' : 's' + (b.sector + 1);
      addDev(b.id, {
        label: b.label, code: ['BND_CTL', 'BND_DRV'], sector: b.sector, subsystem: 'boundaries', host: 'ctl.lifesupport', groups: (b.gate !== undefined ? ['bnd.gate_parts'] : b.lk ? ['bnd.airlock.' + b.lk] : ['bnd.hatches']).concat(bndGroups(b)), docTerminal: 'doc.lifesupport',
        power: { bus, circuit: b.circuit || 'boundaries', kW: b.powerKW, priority: 1 },
        // Note: a jammed leaf still answers over its controller (reported as blocked); only loss of supply silences it.
        alive: () => REG.get(b.id).load.powered(),
        obs: {
          position: () => S.bnd[b.id].pos * 100, sealed: () => partSealed(b.id), blocked: () => !!(S.bnd[b.id].stall || S.bnd[b.id].jam || !bndPowered(b)), dp: () => dpAcross(b),
          presence: () => !!S.bnd[b.id].presence, dp_abs: () => Math.abs(dpAcross(b)), conflict_open: () => lockConflict(b), stalled: () => !!S.bnd[b.id].stall, powered: () => bndPowered(b), side_leak_rate: () => sideLeakRate(b),
          auto_policy: () => (b.lk ? 'sequencer' : b.kind === 'door' ? 'presence' : b.lock || b.vac ? 'closed' : 'open'), dp_interlock: () => !b.noDp,
        },
        settings: {
          mode: { get: () => S.bnd[b.id].mode, set: (v, o) => { bndReg(b.id, { mode: v, autoClosed: false }, o); } },
          dp_limit: { get: () => S.bnd[b.id].dp_limit, set: (v, o) => { bndReg(b.id, { dp_limit: v }, o); } },
          interlock_enabled: { get: () => S.bnd[b.id].interlock, set: (v, o) => { bndReg(b.id, { interlock: !!v }, o); } },
          // Note: C12-PLANT-A: drive primitive and card registers written by the installed boundary programs.
          motor_request: { get: () => S.bnd[b.id].req * 100, set: (v) => { const s = S.bnd[b.id], r = sat(fin(+v, 0) / 100); if (r !== s.req) { s.req = r; s.reqT = ops.clock.t; } } },
          hold: { get: () => !!S.bnd[b.id].autoClosed, set: (v, o) => { bndReg(b.id, { autoClosed: !!v }, o); } },
          interlock_held: { get: () => !!S.bnd[b.id].ilk, set: (v) => { setIlkHeld(b, S.bnd[b.id], !!v, null); } },
          override: { get: () => !!S.bnd[b.id].override, set: (v, o) => { bndReg(b.id, { override: !!v }, o); } },
        },
        calls: { open: (a, o) => commandBoundary(b.id, true, o), close: (a, o) => commandBoundary(b.id, false, o) },
        damage: (hit) => {
          // Note: FIX-F2: an airlock hatch or valve seal is damaged by any real impact; heavy impacts also jam it.
          if (b.lk && impactLike(hit.mechanism) && hit.severity > 0.1) { const s = S.bnd[b.id]; s.cond = Math.max(0, s.cond - hit.severity); if (hit.severity > 0.5) s.jam = true; return b.id + ' seal ' + Math.round(s.cond * 100) + ' %' + (s.jam ? ', jammed' : ''); }
          if (impactLike(hit.mechanism) && hit.severity > 0.5) { S.bnd[b.id].jam = true; S.bnd[b.id].cond = Math.max(0, 1 - hit.severity); return b.id + ' jammed'; } return null;
        },
      });
    }
    // ---- FIX-F2: airlock depress pumps and airlock aggregates (passage cycle through the parts in order)
    for (const k of LOCK_KEYS) {
      const L = LOCKS[k], pid = L.agg + '_pump', pm = () => S.locks[k].pump, parts = LOCK_PARTS.map((p) => lockPart(k, p));
      const bus = L.sector === 'garden' ? 'garden' : 's' + (L.sector + 1), grp = ['bnd.airlock.' + k];
      addDev(pid, {
        label: L.label + ' depress pump', code: ['PUMP_CTL', 'PUMP_DRV'], sector: L.sector, subsystem: 'boundaries', host: 'ctl.lifesupport', groups: grp, docTerminal: 'doc.lifesupport',
        power: { bus, circuit: L.circuit, kW: 0.02, peakKW: L.kW, priority: 2 },
        alive: () => REG.get(pid).load.powered() && pm().cond > 0,
        obs: { flow: () => pm().actual * fin(pm().f, 1) * L.Sv * 1000, current: () => (REG.get(pid).load.powered() ? (REG.get(pid).load.demand() * 1000) / 690 : 0), actual_speed: () => pm().actual * 100, running: () => pm().actual > 0.05, control_source: () => (pm().refSel === 'local' ? 'local' : pm().src || 'local') },
        settings: {
          // Note: C12-PLANT-A: hand speed (reference local); remote follows drive_request, which the installed airlock program writes.
          speed: { get: () => fin(pm().hand, 0), set: (v) => { pm().hand = clamp(fin(+v, 0), 0, 100); } },
          reference: { get: () => pm().refSel || 'remote', set: (v) => { pm().refSel = v === 'local' ? 'local' : 'remote'; } },
          drive_request: { get: () => fin(pm().local, 0), set: (v, op2) => { pm().local = clamp(fin(+v, 0), 0, 100); const og = op2 && op2.origin; pm().src = (og && (og.host || og.terminal)) || 'local'; } },
        },
        calls: {
          start: (a, o) => { pm().stopped = false; startJob(o, 'lockpump_state', { k, run: true }); },
          stop: (a, o) => { pm().stopped = true; startJob(o, 'lockpump_state', { k, run: false }); },
        },
        damage: (hit) => { if (impactLike(hit.mechanism) && hit.severity > 0.3) { pm().cond = Math.max(0, pm().cond - hit.severity); return pid + ' damaged'; } return null; },
      });
      addDev(L.agg, {
        label: L.title, code: ['BND_CTL', 'LCK_SEQ'], sector: L.sector, subsystem: 'boundaries', host: L.ctl === 'ctl.lifesupport' ? 'ctl.lifesupport' : 'ctl.docking', groups: ['bnd.airlocks'], docTerminal: L.ctl === 'ctl.lifesupport' ? 'doc.lifesupport' : 'doc.docking',
        alive: () => parts.some((p) => ops.equip.alive(p)),
        obs: Object.assign(aggCard(parts).obs, { position: () => S.bnd[lockPart(k, 'outer')].pos * 100, sealed: () => partSealed(lockPart(k, 'inner')) && partSealed(lockPart(k, 'outer')), blocked: () => parts.some((p) => S.bnd[p].stall || S.bnd[p].jam || !bndPowered(BNDS[BIDX[p]])), dp: () => cP(comp(L.cabin)) - lockP(L), lock_state: () => lockState(k), card_time: () => ops.clock.t, gas_dt: () => comp(L.cid).T - comp(L.cabin).T }),
        settings: {
          ...aggCard(parts).settings,
          cycle_ok: { get: () => S.locks[k].cycleOk !== false, set: (v) => { S.locks[k].cycleOk = !!v; } },
          mode: { get: () => lockView(k).mode, set: (v) => { if (v === 'auto') return; const r = lockCycle(k, v === 'open' ? 'vented' : 'pressurised', { passage: true }); if (!r.ok && !r.already) return { error: { code: LOCK_CODE[r.kind] || 'E-BND-0401', detail: r.why } }; } },
          dp_limit: { get: () => S.bnd[lockPart(k, 'inner')].dp_limit, set: (v, o) => { for (const p of parts) bndReg(p, { dp_limit: v }, o); } },
          interlock_enabled: { get: () => S.bnd[lockPart(k, 'inner')].interlock, set: (v, o) => { for (const p of parts) bndReg(p, { interlock: !!v }, o); } },
        },
        calls: { open: (a, o) => lockAggCmd(k, 'vented', o), close: (a, o) => lockAggCmd(k, 'pressurised', o) },
      });
    }
    for (let i = 0; i < 12; i++) {
      const id = 'bnd.gate_' + H.C.GATE_TAGS[i], parts = [0, 1, 2].map((di) => `bnd.gate_${H.C.GATE_TAGS[i]}_door_${di}`).concat([`bnd.gate_${H.C.GATE_TAGS[i]}_membrane`, `bnd.gate_${H.C.GATE_TAGS[i]}_duct`]);
      addDev(id, {
        label: 'Gate ' + H.C.GATE_NAMES[i] + ' (arch)', code: 'BND_CTL', sector: Math.floor(i / 2), subsystem: 'boundaries', host: 'ctl.lifesupport', groups: ['bnd.gates'], docTerminal: 'doc.lifesupport',
        alive: () => parts.some((p) => ops.equip.alive(p)),
        obs: Object.assign(aggCard(parts).obs, { position: () => (100 * gateArea(i)) / 3000, sealed: () => gateSealed(i), blocked: () => parts.some((p) => S.bnd[p].stall || S.bnd[p].jam), dp: () => cP(comp(cellBeforeGate(i))) - cP(comp(cellAfterGate(i))) }),
        settings: {
          ...aggCard(parts).settings,
          mode: { get: () => S.bnd[`bnd.gate_${H.C.GATE_TAGS[i]}_membrane`].mode, set: (v, o) => { for (const p of parts) bndReg(p, { mode: v, autoClosed: false }, o); } },
          dp_limit: { get: () => S.bnd[parts[1]].dp_limit, set: (v, o) => { for (const p of parts) bndReg(p, { dp_limit: v }, o); } },
          interlock_enabled: { get: () => S.bnd[parts[1]].interlock, set: (v, o) => { for (const p of parts) bndReg(p, { interlock: !!v }, o); } },
        },
        calls: {
          open: (a, o) => { for (const p of parts) if (!commandBoundary(p, true, null)) { reject(o, 'E-BND-0402', p + ' interlock refused'); return; } startJob(o, 'multi_bnd', { parts, target: 1 }); },
          close: (a, o) => { for (const p of parts) commandBoundary(p, false, null); startJob(o, 'multi_bnd', { parts, target: 0 }); },
        },
      });
      // Note: G16: the gate's emergency release unit (observations only) and the native handlers of its two face pushbuttons; generated for every gate, none special-cased.
      addDev(id + '.release', {
        label: 'Gate ' + H.C.GATE_NAMES[i] + ' emergency release', code: 'GATE_REL', sector: Math.floor(i / 2), subsystem: 'boundaries', host: 'ctl.lifesupport', groups: ['bnd.gate_releases'], docTerminal: 'doc.lifesupport',
        alive: () => true,
        obs: { charge: () => 100 * S.grel[i].ch, cycles: () => relCycles(i), state: () => relView(i).state, last_release: () => { const l = S.grel[i].last; return l ? ops.clock.fmt(l.t) + ' side ' + l.face.toUpperCase() + ': ' + (l.ok ? l.text : 'refused, ' + l.text) : 'none'; }, hold_left: () => (relHeld(S.grel[i], ops.clock.t) ? Math.max(0, S.grel[i].hold - ops.clock.t) : 0) },
      });
      for (const face of ['a', 'b']) {
        const cid = id + '.release_' + face + '_button';
        ops.events.subscribe(cid, 'PRESSED', () => gateRelease(i, face), { id: 'native.gate_release.' + cid, kind: 'native', order: 10 });
      }
    }
    // ---- water
    // Note: C12-PLANT-A: each tank also carries its two transfer-manifold valves (primitives of the water_transfer program).
    for (const [id, t] of Object.entries(TANKS)) addDev(id, { label: t.label, code: 'WTR_TANK', sector: t.sector, subsystem: 'water', host: 'ctl.water', groups: ['water.tanks'], power: { bus: t.sector === 'garden' ? 'garden' : 's' + (t.sector + 1), circuit: 'water', kW: 0.1, priority: 2 }, alive: () => REG.get(id).load.powered(), obs: { level: () => S.water.tanks[id].L, fill: () => (100 * S.water.tanks[id].L) / t.cap, suction_position: () => 100 * fin(xferState().suc[id], 0), fill_position: () => 100 * fin(xferState().fill[id], 0) }, settings: { suction_request: { get: () => 100 * fin(xferState().suc[id], 0), set: (v) => { xferState().suc[id] = sat(fin(+v, 0) / 100); } }, fill_request: { get: () => 100 * fin(xferState().fill[id], 0), set: (v) => { xferState().fill[id] = sat(fin(+v, 0) / 100); } } } });
    addDev('water.controller', {
      label: 'Water plant controller', code: 'WTR_CTL', sector: 4, room: 'Water Recovery', subsystem: 'water', host: 'ctl.water', docTerminal: 'doc.water',
      power: { bus: 's5', circuit: 'water', kW: 1, priority: 1 },
      alive: () => REG.get('water.controller').load.powered(),
      obs: { level: () => S.water.tanks['water.reservoir'].L, flow: () => S.water.irrFlow, losses: () => { const l = S.water.ledger; return l.brine + l.leakedVapour + l.overflow; }, soil_moisture: () => (100 * S.water.soil) / SOIL_CAP, transfer_delivered: () => xferState().delivered },
      settings: {
        irrigation_rate: { get: () => S.water.irrigation_rate, set: (v) => { S.water.irrigation_rate = v; } },
        misting_schedule: { get: () => S.water.misting_schedule, set: (v) => { S.water.misting_schedule = v; } },
        fountain_schedule: { get: () => S.water.fountain_schedule || 'on', set: (v) => { S.water.fountain_schedule = String(v); } },
        irrigation_mode: { get: () => S.water.irrigation_mode, set: (v) => { S.water.irrigation_mode = v; } },
      },
      calls: {
        transfer: (a, o) => {
          const from = refId(a.from), to = refId(a.to);
          const vol = ops.isQty(a.volume) ? ops.qtyIn(a.volume, 'L') : fin(+a.volume, NaN);
          if (!TANKS[from] || !TANKS[to] || from === to) { reject(o, 'E-WTR-0502', 'unknown or identical tanks'); return; }
          if (!(vol > 0)) { reject(o, 'E-WTR-0502', 'volume must be positive'); return; }
          // Note: C12-PLANT-A: entry point of the installed water_transfer procedure.
          aEntry(o, 'plant.water_transfer', { source: from, target: to, volume: ops.qty('VOLUME', vol, 'L') }, 'E-WTR-0502');
        },
      },
    });
    addDev('water.treatment', { label: 'Water processor (WPA)', code: ['WTR_VLV', 'WTR_PROC'], sector: 4, room: 'Water Recovery', subsystem: 'water', host: 'ctl.water', power: { bus: 's5', circuit: 'water', kW: 30, priority: 2 }, alive: () => REG.get('water.treatment').load.powered(), obs: { flow: () => S.water.treatFlow, processing: () => S.water.treatFlow > 0 }, settings: { enabled: { get: () => S.water.valves['water.treatment'].enabled, set: (v) => { S.water.valves['water.treatment'].enabled = !!v; } }, run_request: { get: () => !!S.water.valves['water.treatment'].run, set: (v) => { S.water.valves['water.treatment'].run = !!v; } } } });
    addDev('water.pump_irrigation', pumpDef('water.pump_irrigation', { label: 'Garden irrigation pump', sector: 'garden', subsystem: 'water', host: 'ctl.water', bus: 'garden', circuit: 'water', kW: 120, groups: ['water.pumps'], flow: () => S.water.irrFlow, heatLoop: 'd' }));
    // Note: C12-PLANT-E: irrigation header valves (VLV_DRV); unpowered they hold their opening.
    for (const [vid, label, key] of [['water.drip_valve', 'Garden drip header valve', 'dripPos'], ['water.mist_header', 'Garden misting header valve', 'mistPos']]) {
      addDev(vid, {
        label, code: 'VLV_DRV', sector: 'garden', subsystem: 'water', host: 'ctl.water', groups: ['water.valves'], power: { bus: 'garden', circuit: 'water', kW: 0.05, priority: 3 },
        alive: () => REG.get(vid).load.powered(),
        obs: { position: () => fin(S.water[key], 0) * 100 },
        settings: { position_request: { get: () => fin(S.water[key], 0) * 100, set: (v) => { S.water[key] = sat(fin(+v, 0) / 100); } } },
      });
    }
    addDev('water.pump_transfer', pumpDef('water.pump_transfer', { label: 'Tank transfer pump', sector: 4, subsystem: 'water', host: 'ctl.water', bus: 's5', circuit: 'water', kW: 15, groups: ['water.pumps'], flow: () => 5 * S.pumps['water.pump_transfer'].actual }));
    // Note: FIX-F5: spring lift pumps (river intake at each stream mouth → riser → spring basin) and river circulation boosters; decorative flow, shed at priority 3.
    for (let k = 0; k < 6; k++) {
      const id = 'water.spring_pump_' + k;
      const d = pumpDef(id, { label: 'Spring lift pump ' + k + ' (river → spring basin ' + k + ')', sector: 'garden', subsystem: 'water', host: 'ctl.water', bus: 'garden', circuit: 'water', kW: 30, groups: ['water.pumps', 'water.springs'], flow: () => S.water.cyc.lift[k] * 1000 });
      d.power.priority = 3;
      d.obs.current = () => (REG.get(id).load.powered() ? (S.loads[id].demand * 1000) / 690 : 0);
      addDev(id, d);
    }
    for (let b = 0; b < 3; b++) { const d = pumpDef('water.river_booster_' + b, { label: 'River circulation booster ' + b, sector: 'garden', subsystem: 'water', host: 'ctl.water', bus: 'garden', circuit: 'water', kW: Math.ceil(GW.boosterKW), groups: ['water.pumps', 'water.river'], flow: () => S.water.cyc.v * GW.Ar * 1000 }); d.power.priority = 3; addDev('water.river_booster_' + b, d); }
    for (let k = 0; k < 6; k++) addDev('water.fountain_' + k, pumpDef('water.fountain_' + k, { label: 'Fountain recirculation pump ' + k, sector: 'garden', subsystem: 'water', host: 'ctl.water', bus: 'garden', circuit: 'water', kW: 6, groups: ['water.fountains'], flow: () => 20 * S.pumps['water.fountain_' + k].actual }));
    for (let k = 0; k < 12; k++) {
      const id = 'water.mast_' + String(k).padStart(2, '0');
      // Note: C12-PLANT-E: a mast has one solenoid, so WTR_VLV run_request is its enable and processing means it is delivering mist.
      addDev(id, { label: 'Misting mast ' + k, code: 'WTR_VLV', sector: 'garden', subsystem: 'water', host: 'ctl.water', groups: ['water.masts'], power: { bus: 'garden', circuit: 'water', kW: 0.3, priority: 3 }, alive: () => REG.get(id).load.powered(), obs: { flow: () => S.water.valves[id].out * 6, processing: () => S.water.valves[id].out > 0 }, settings: { enabled: { get: () => S.water.valves[id].enabled, set: (v) => { S.water.valves[id].enabled = !!v; } }, run_request: { get: () => !!S.water.valves[id].enabled, set: (v) => { S.water.valves[id].enabled = !!v; } } } });
    }
    // ---- lighting and optics
    for (const [id, Lp] of Object.entries(LIGHTS)) {
      addDev(id, {
        label: 'Lighting ' + Lp.area, code: ['LGT_CTL', 'LAMP_DRV'], sector: BUS_SECTOR[Lp.bus], subsystem: 'lighting', host: 'ctl.lighting', groups: /ring_/.test(id) ? ['lighting.ring'] : ['lighting.other'],
        power: { bus: Lp.bus, circuit: 'lighting', kW: Lp.kW, priority: id === 'lighting.crop_bays' ? 3 : id === 'lighting.garden' ? 4 : 2, heatLoop: BUS_LOOP[Lp.bus] },
        alive: () => REG.get(id).load.powered() || hostAlive('ctl.lighting'),
        sensorAlive: () => hostAlive('ctl.lighting'),
        obs: { illuminance: () => S.lights[id].out * Lp.lux + (Lp.area === 'crop' ? 0 : S.lights[id].nat * (Lp.area === 'garden' ? 60000 : 20000)), power: () => (REG.get(id).load.powered() ? Lp.kW * S.lights[id].out : 0), daylight: () => S.lights[id].nat * 100 },
        settings: { level: { get: () => S.lights[id].level, set: (v) => { S.lights[id].level = v; } }, schedule: { get: () => S.lights[id].schedule, set: (v) => { S.lights[id].schedule = v; } }, level_request: { get: () => fin(S.lights[id].req, 0) * 100, set: (v) => { S.lights[id].req = sat(fin(+v, 0) / 100); } } },
      });
    }
    const OPT = { 'optics.primary_mirror': ['Despun primary mirror (+Y pole)', 'garden', 'ext.pole.pos', 40], 'optics.ring_mirror': ['Ring mirror facets (−Y strip)', 's2', 'ext.ring.mirror', 60] };
    for (let k = 0; k < 6; k++) OPT['optics.shutters_s' + (k + 1)] = ['Debris shutters sector ' + (k + 1), 's' + (k + 1), null, 30];
    for (const [id, [label, bus, expo, kW]] of Object.entries(OPT)) {
      OPT_KW[id] = kW;
      addDev(id, {
        label, code: ['OPT_CTL', 'OPT_DRV'], sector: BUS_SECTOR[bus], subsystem: 'lighting', host: 'ctl.lighting', groups: ['optics'], exposure: expo || undefined, exposureInfo: expo ? { area: 5000, shield: 0, hardJ: 5e7 } : undefined,
        power: { bus, circuit: 'lighting', kW, priority: 2 },
        alive: () => REG.get(id).load.powered(),
        obs: { delivered: () => S.optics[id].delivered * 100, pointing_error: () => S.optics[id].err, condition: () => S.optics[id].cond * 100, position: () => S.optics[id].pos * 100 },
        settings: { mode: { get: () => S.optics[id].mode, set: (v) => { if (/shutters/.test(id) ? !['deploy', 'park', 'schedule'].includes(v) : v === 'deploy') return { error: { code: 'R-DEV-0009', detail: v + ' not supported by ' + id } }; S.optics[id].mode = v; } }, position_request: { get: () => fin(S.optics[id].req, S.optics[id].pos) * 100, set: (v) => { S.optics[id].req = sat(fin(+v, 0) / 100); } } },
        damage: (hit) => { if (!impactLike(hit.mechanism)) return null; const o = S.optics[id]; const lost = Math.min(o.cond, 0.02 + 0.3 * hit.severity); o.cond -= lost; return label + ': ' + Math.round(lost * 100) + ' % of facets lost'; },
      });
    }
    addDev('optics.louvers', { label: 'Fixed sun louvers (vault and +Y glass)', code: 'OPT_FIXED', sector: 0, subsystem: 'lighting', obs: { condition: () => 100 } });
    // ---- habitat utilities (idle unless someone uses them: no demand for absent occupants)
    const HAB = { 'habitat.galley': ['Galley (Crew & Operations)', 12, 0.3, 0.5], 'habitat.hygiene': ['Hygiene block (showers, washrooms)', 8, 0.2, 6], 'habitat.laundry': ['Laundry', 5, 0.1, 1.5], 'habitat.cabin_climate': ['Cabin climate (Home Core cabins)', 6, 0.5, 0] };
    for (const [id, [label, kwOn, kwSb, lpm]] of Object.entries(HAB)) {
      addDev(id, {
        label, code: 'HAB_CTL', sector: 0, subsystem: 'lifesupport', host: 'ctl.lifesupport', groups: ['habitat.utilities'],
        power: { bus: 's1', circuit: 'habitat', kW: kwOn, priority: 4 },
        alive: () => REG.get(id).load.powered(),
        obs: { power: () => (REG.get(id).load.powered() ? habKW(id, kwOn, kwSb) : 0), water_use: () => (REG.get(id).load.powered() && S.hab[id].mode === 'on' ? lpm / 60 : 0) },
        settings: { mode: { get: () => S.hab[id].mode, set: (v) => { S.hab[id].mode = v; } } },
      });
      HABDEF[id] = { kwOn, kwSb, lpm };
    }
    // ---- biosphere
    addDev('garden.biome', {
      label: 'Hub Garden biome', code: 'GRD_CTL', sector: 'garden', subsystem: 'garden', host: 'ctl.garden', docTerminal: 'doc.garden',
      power: { bus: 'garden', circuit: 'garden', kW: 2, priority: 2 }, alive: () => REG.get('garden.biome').load.powered(),
      obs: { health: () => S.bio.health * 100, soil_moisture: () => (100 * S.water.soil) / SOIL_CAP, dli: () => S.bio.dli, stress: () => S.bio.stress },
      settings: { care_routine: { get: () => S.bio.care_routine, set: (v) => { S.bio.care_routine = v; } } },
    });
    addDev('garden.crop_bays', {
      label: 'Sealed crop bays', code: 'GRD_CTL', sector: 2, room: 'Grow Hall A', subsystem: 'garden', host: 'ctl.garden', docTerminal: 'doc.garden',
      power: { bus: 's3', circuit: 'garden', kW: 25, priority: 3 }, alive: () => REG.get('garden.crop_bays').load.powered(),
      obs: { health: () => S.bio.crop * 100, soil_moisture: () => 62, dli: () => S.bio.cropDli, stress: () => (S.bio.cropDli < 12 ? 'light' : 'none') },
      settings: { care_routine: { get: () => S.bio.care_routine, set: (v) => { S.bio.care_routine = v; } } },
    });
    addDev('garden.care', { label: 'Garden care robots (docks)', code: 'CTL_HOST', sector: 'garden', subsystem: 'garden', power: { bus: 'garden', circuit: 'garden', kW: 25, priority: 3 }, alive: () => REG.get('garden.care').load.powered(), obs: { status: () => (REG.get('garden.care').load.powered() ? 'running' : 'down'), ups: () => 100 } });
    // Note: C12-PLANT-E: circulation fans have a FAN_DRV (plant.garden_aeration requests the speed); CTL_HOST status stays for existing readers.
    addDev('garden.fans', { label: 'Garden circulation fans', code: ['CTL_HOST', 'FAN_DRV'], sector: 'garden', subsystem: 'garden', host: 'ctl.garden', power: { bus: 'garden', circuit: 'garden', kW: 600, priority: 2 }, alive: () => REG.get('garden.fans').load.powered(), obs: { status: () => (REG.get('garden.fans').load.powered() && fin(S.bio.fanN, 1) > 0.05 ? 'running' : 'down'), ups: () => 100, running: () => REG.get('garden.fans').load.powered() && fin(S.bio.fanN, 1) > 0.05, actual_speed: () => fin(S.bio.fanN, 1) * 100 }, settings: { speed_request: { get: () => fin(S.bio.fanReq, 1) * 100, set: (v) => { S.bio.fanReq = sat(fin(+v, 0) / 100); } } } });
    // ---- radiation
    const RM = { 'rad.mon.core': 'atm.home_core', 'rad.mon.garden': 'atm.garden', 'rad.mon.hull': 'atm.ring.s1' };
    for (let k = 0; k < 6; k++) RM['rad.mon.s' + (k + 1)] = 'atm.ring.s' + (k + 1);
    for (const [id, cid] of Object.entries(RM)) {
      RADMON[id] = { comp: cid, exterior: id === 'rad.mon.hull' };
      const sec = COMPS[CIDX[cid]].sector;
      addDev(id, {
        label: id === 'rad.mon.hull' ? 'Hull radiation monitor (exterior)' : 'Radiation monitor ' + COMPS[CIDX[cid]].label, code: 'RAD_MON', sector: sec, subsystem: 'radiation', host: 'ctl.lifesupport', groups: ['rad.monitors'],
        power: { bus: sec === 'garden' ? 'garden' : 's' + (sec + 1), circuit: 'eclss', kW: 0.05, priority: 1 },
        exposure: id === 'rad.mon.hull' ? 'ext.ring.s1' : undefined,
        alive: () => REG.get(id).load.powered() && S.radmon[id].cond > 0,
        obs: { dose_rate: () => ({ __v: S.radmon[id].rate, q: S.radmon[id].sat ? 'suspect' : 'good', note: S.radmon[id].sat ? 'detector saturated' : null }), accumulated: () => S.radmon[id].acc, alarm: () => S.radmon[id].rate > S.radmon[id].alarm_threshold },
        settings: { alarm_threshold: { get: () => S.radmon[id].alarm_threshold, set: (v) => { S.radmon[id].alarm_threshold = v; } } },
        damage: (hit) => { if (hit.mechanism === 'dose' || hit.mechanism === 'radiation') { if (fin(hit.doseGy, 0) > 50) { S.radmon[id].cond = 0.7; return id + ': detector degraded'; } return null; } if (impactLike(hit.mechanism) && hit.severity > 0.4) { S.radmon[id].cond = 0; return id + ' destroyed'; } return null; },
      });
    }
    addDev('rad.refuge.home_core', {
      label: 'Home Core refuge (Haven A)', code: 'RAD_REF', sector: 0, room: 'Home Core · Haven A', subsystem: 'radiation', host: 'ctl.lifesupport', docTerminal: 'doc.lifesupport',
      power: { bus: 's1', circuit: 'eclss', kW: 2, priority: 1 }, alive: () => REG.get('rad.refuge.home_core').load.powered(),
      obs: { sealed: () => partSealed('bnd.home_core_portal'), dose_rate: () => derivedFrom('rad.mon.core', 'dose_rate') },
      settings: { mode: { get: () => S.refuge.mode, set: (v) => setRefuge(v) } },
    });
    registerHazards();
  }
  // Note: HAZ-SIM equipment: fire panel, detectors, water-mist systems, zone cable trays, ammonia lines, garden oxygen riser.
  function registerHazards() {
    const numSet = (get, set) => ({ get, set: (v) => { const x = +v; if (!Number.isFinite(x) || x < 0) return { error: { code: 'R-DEV-0009', detail: 'value must be a non-negative number' } }; set(x); } });
    addDev(PANEL, {
      label: 'Fire detection panel', code: 'FIR_CTL', sector: 0, room: 'Operations Centre · SECTOR COMPUTERS', subsystem: 'lifesupport', host: 'ctl.lifesupport', groups: ['fire.system'], docTerminal: 'doc.lifesupport',
      power: { bus: 's1', circuit: 'eclss', kW: 0.5, priority: 1 }, noNet: true,
      alive: () => panelAlive(),
      obs: { alarms: () => Object.values(S.fire.det).filter((d) => d.alarm).length, zones_in_alarm: () => Object.entries(S.fire.det).filter(([, d]) => d.alarm).map(([c]) => c).join(', ') || 'none', battery: () => S.fire.panel.bat * 100, supply: () => !!REG.get(PANEL).load.powered() },
      settings: {
        vent_stop: { get: () => S.fire.set.vent_stop, set: (v) => { S.fire.set.vent_stop = !!v; } },
        mist_auto: { get: () => S.fire.set.mist_auto, set: (v) => { S.fire.set.mist_auto = !!v; } },
        auto_close_gates: { get: () => S.fire.set.auto_close_gates, set: (v) => { S.fire.set.auto_close_gates = !!v; } },
        confirm: { get: () => S.fire.set.confirm, set: (v) => { S.fire.set.confirm = v; } },
        smoke_limit: numSet(() => S.fire.set.smoke_limit, (x) => { S.fire.set.smoke_limit = x; }),
        co_limit: numSet(() => S.fire.set.co_limit, (x) => { S.fire.set.co_limit = x; }),
        nh3_limit: numSet(() => S.fire.set.nh3_limit, (x) => { S.fire.set.nh3_limit = x; }),
      },
      calls: {
        // Note: C12-PLANT-A: entry points of the installed fire_zone_isolate / fire_zone_reset / fire_manual_alarm procedures.
        isolate_zone: (a, o) => { const cid = KEY_CID[a.zone]; if (!cid) { reject(o, 'E-FIR-1009', 'unknown zone ' + a.zone); return; } aEntry(o, 'plant.fire_zone_isolate', { det: 'fire.det.' + a.zone }, 'E-FIR-1009'); },
        reset_zone: (a, o) => { const cid = KEY_CID[a.zone]; if (!cid) { reject(o, 'R-DEV-0009', 'unknown zone ' + a.zone); return; } aEntry(o, 'plant.fire_zone_reset', { det: 'fire.det.' + a.zone }, 'R-DEV-0009'); },
        trigger: (a, o) => { const cid = KEY_CID[a.zone]; if (!cid) { reject(o, 'R-DEV-0009', 'unknown zone ' + a.zone); return; } if (detOf(cid)) detOf(cid).src = (o.origin && (o.origin.terminal || o.origin.program)) || 'terminal'; aEntry(o, 'plant.fire_manual_alarm', { det: 'fire.det.' + a.zone }, 'E-FIR-1008'); },
      },
      damage: (hit) => burnPlant(PANEL, hit),
    });
    for (const c of COMPS) {
      if (!fireComp(c.id)) continue;
      const key = zoneKey(c.id), id = 'fire.det.' + key;
      KEY_CID[key] = c.id;
      const det = () => S.fire.det[c.id] || { alarm: false, confirmed: false };
      addDev(id, {
        label: 'Fire detector · ' + c.label, code: 'FIR_DET', sector: c.sector, subsystem: 'lifesupport', host: PANEL, groups: ['fire.detectors'], docTerminal: 'doc.lifesupport', noNet: true,
        alive: () => panelAlive(),
        obs: {
          smoke: () => { const d = detPoll(c.id); return d.last ? d.last.smoke : detReading(c.id).smoke; },
          co: () => { const d = detPoll(c.id); return d.last ? d.last.co : detReading(c.id).co; },
          nh3: () => { const d = detPoll(c.id); return d.last ? d.last.nh3 : detReading(c.id).nh3; },
          temperature: () => { const d = detPoll(c.id); return d.last ? d.last.tempC : comp(c.id).T - K0; },
          state: () => (det().confirmed ? 'confirmed' : det().alarm ? 'alarm' : 'normal'),
          flame: () => !!(detPoll(c.id).last && det().last.flame),
          ventilation: () => fireGroup('fire.vent.' + key), isolation: () => fireGroup('fire.iso.' + key), release: () => fireGroup('fire.release.' + key), mist: () => fireGroup('fire.mist_of.' + key), gates: () => fireGroup('fire.gates.' + key),
          isolated: () => isoParts(c.id).every((p) => partSealed(p)),
        },
        // Note: C12-PLANT-A: panel zone registers (fire_detection program memory); edges report and fire events in detSet.
        settings: {
          alarm: { get: () => !!det().alarm, set: (v) => { detSet(c.id, 'alarm', !!v); } },
          confirmed: { get: () => !!det().confirmed, set: (v) => { detSet(c.id, 'confirmed', !!v); } },
          alarm_kind: { get: () => det().kind || 'none', set: (v) => { detSet(c.id, 'kind', v); } },
          pre_alarm: { get: () => !!det().pre, set: (v) => { detSet(c.id, 'pre', !!v); } },
          quiet_time: { get: () => fin(det().quiet, 0), set: (v) => { detSet(c.id, 'quiet', fin(+v, 0)); } },
          responded: { get: () => !!det().responded, set: (v) => { detSet(c.id, 'responded', !!v); } },
          vent_stopped: { get: () => !!det().ventStopped, set: (v) => { detSet(c.id, 'vent_stopped', !!v); } },
          manual: { get: () => !!det().manual, set: (v) => { detSet(c.id, 'manual', !!v); } },
        },
      });
      ops.equip.get(id).fireZone = c.id;
      for (const p of ventParts(c.id)) ops.equip.addToGroup('fire.vent.' + key, p);
      for (const p of isoParts(c.id)) ops.equip.addToGroup('fire.iso.' + key, p);
      for (const p of releaseParts(c.id)) ops.equip.addToGroup('fire.release.' + key, p);
      for (const g of gatesOf(c.id)) ops.equip.addToGroup('fire.gates.' + key, g);
      if (ZBY[c.id] && ZBY[c.id].mist) ops.equip.addToGroup('fire.mist_of.' + key, 'fire.mist.' + ZBY[c.id].key);
    }
    for (const z of ZLIST) {
      if (z.mist) {
        const id = 'fire.mist.' + z.key, m = () => S.fire.mist[z.key];
        addDev(id, {
          label: 'Water mist · ' + z.label, code: 'FIR_MIST', sector: z.sector, subsystem: 'lifesupport', host: PANEL, groups: ['fire.mist'], docTerminal: 'doc.lifesupport',
          power: { bus: 's' + (z.sector + 1), circuit: 'fire', kW: 45, priority: 1 }, noNet: true,
          alive: () => panelAlive(),
          obs: { discharging: () => !!m().flowing, flow: () => m().flow || 0, water_used: () => m().used, supply: () => S.water.tanks['water.reserve'].L, flame: () => mistFlame(z), gas_temperature: () => mistGasC(z) },
          settings: {
            mode: { get: () => m().mode, set: (v) => { m().mode = v; if (v === 'off') m().on = false; } }, soak_time: { get: () => m().soak, set: (v) => { m().soak = v; } },
            // Note: C12-PLANT-A: registers of the fire_detection program's mist supervision.
            auto_started: { get: () => !!m().auto, set: (v) => { m().auto = !!v; } },
            quiet_time: { get: () => fin(m().quiet, 0), set: (v) => { m().quiet = fin(+v, 0); } },
          },
          calls: {
            discharge: (a, o) => { const mm = m(); if (mm.mode === 'off') { reject(o, 'E-FIR-1005', id + ' mode off'); return; } const was = mm.on; mm.on = true; mm.auto = false; mm.quiet = 0; if (!was) { mm.t0 = ops.clock.t; raiseOnce('mist:' + z.key + ':' + mm.t0, 'E-FIR-1004', id, 'discharge requested' + (o.origin && (o.origin.program || o.origin.terminal) ? ' by ' + (o.origin.program || o.origin.terminal) : '')); } startJob(o, 'mist_start', { key: z.key }); },
            stop: (a, o) => { m().on = false; m().auto = false; ops.op.update(o, { status: 'done', note: id + ' stopped' }); },
          },
        });
        ops.equip.get(id).fireZone = z.cid;
      }
      if (z.kind !== 'pipe') {
        const id = 'power.cable.' + z.key + '.tray';
        TRAY_ZONE[id] = z.cid;
        CABLE_CIRCUIT[id] = circuitId('s' + (z.sector + 1), 'aux');
        addDev(id, {
          label: 'Cable trays · ' + z.label, code: 'PWR_CABLE', sector: z.sector, room: z.label, subsystem: 'power', host: 'ctl.power', groups: ['power.trays'],
          obs: { condition: () => 100 * S.fire.trays[id].ins, insulation: () => 100 * S.fire.trays[id].ins, fault: () => !!S.fire.trays[id].faulted },
          damage: (hit) => {
            const t = S.fire.trays[id];
            if (hit.mechanism === 'short' || hit.mechanism === 'transient' || hit.kind === 'transient') return powerFault(id, { kind: 'short', compartment: z.cid, energyJ: hit.energyJ }).effect;
            if (!impactLike(hit.mechanism)) return null;
            t.ins = Math.max(0, t.ins - 0.5 * hit.severity);
            return powerFault(id, { kind: 'short', compartment: z.cid, energyJ: fin(hit.energyJ, 3e5) }).effect + '; tray insulation damaged';
          },
        });
        ops.equip.get(id).fireZone = z.cid;
      }
    }
    for (const [k, D] of Object.entries(NH3_LINES)) {
      const id = 'thermal.nh3_line_' + k, n = () => S.nh3[id];
      addDev(id, {
        label: 'Ammonia line ' + k.toUpperCase() + ' (double-walled, pipeway ' + k.toUpperCase() + ')', code: 'THM_NH3', sector: D.sector, room: 'Lower-hull pipeway ' + k.toUpperCase(), subsystem: 'thermal', host: 'ctl.thermal', groups: ['thermal.nh3'], docTerminal: 'doc.thermal',
        power: { bus: 's' + (D.sector + 1), circuit: 'thermal', kW: 0.3, priority: 1, heatLoop: null },
        alive: () => REG.get(id).load.powered(),
        obs: { pressure: () => n().P, temperature: () => S.thermal[k].Tr, inventory: () => (n().valve > 0.05 ? n().inv : Math.min(n().inv, n().trapped)), annulus_pressure: () => n().ann, leak_detect: () => Math.abs(n().ann - 100) > 50, isolated: () => n().valve < 0.05, relief: () => !!n().relief },
        settings: { auto_isolate: { get: () => n().auto_isolate, set: (v) => { n().auto_isolate = v; } }, isolate_request: { get: () => !!n().isolate, set: (v) => { n().isolate = !!v; } } },
        calls: { isolate: (a, o) => { n().isolate = true; startJob(o, 'nh3_valve', { id, target: 0 }); }, restore: (a, o) => { n().isolate = false; startJob(o, 'nh3_valve', { id, target: 1 }); } },
        damage: (hit) => nh3Damage(k, hit),
      });
      ops.equip.get(id).fireZone = D.pipe;
    }
    // Note: the crew member's mask telemetry reaches the core switch over the personal radio (a leaf node: no path runs through it).
    addDev('crew.mask', {
      label: 'Breathing mask (worn)', code: 'CRW_MASK', sector: 0, subsystem: 'lifesupport', groups: ['crew'], docTerminal: 'doc.lifesupport', noNet: true,
      alive: () => !!(S.player.alive),
      obs: { worn: () => !!(S.player.mask.worn && S.player.mask.remainingS > 0), kind: () => (S.player.mask.worn ? S.player.mask.kind || 'none' : 'none'), remaining: () => (S.player.mask.kind ? S.player.mask.remainingS : 0) },
    });
    addDev('lss.o2_riser_garden', {
      label: 'Garden oxygen riser (ECLSS-A → Hub Garden via spoke E)', code: 'GAS_LINE', sector: 'garden', subsystem: 'lifesupport', host: 'ctl.lifesupport', groups: ['lss.lines'], docTerminal: 'doc.lifesupport',
      power: { bus: 's5', circuit: 'eclss', kW: 0.1, priority: 1 }, alive: () => REG.get('lss.o2_riser_garden').load.powered(),
      obs: { flow: () => (S.fire.o2leak['lss.o2_riser_garden'].flowing ? S.fire.o2leak['lss.o2_riser_garden'].kgps : 0), pressure: () => (S.gasline['lss.o2_riser_garden'].valve === 'open' ? 800 - 200 * sat(S.fire.o2leak['lss.o2_riser_garden'].kgps) : 0), leak_detect: () => S.fire.o2leak['lss.o2_riser_garden'].kgps > 0.01 && S.gasline['lss.o2_riser_garden'].valve === 'open' },
      settings: { valve: { get: () => S.gasline['lss.o2_riser_garden'].valve, set: (v) => { S.gasline['lss.o2_riser_garden'].valve = v; } } },
      damage: (hit) => {
        if (!(impactLike(hit.mechanism) || hit.mechanism === 'overpressure' || hit.mechanism === 'fire')) return null;
        const L = S.fire.o2leak['lss.o2_riser_garden'];
        L.kgps = Math.min(3, L.kgps + 2.5 * hit.severity);
        raiseOnce('o2line', 'E-TOX-1106', 'lss.o2_riser_garden', L.kgps.toFixed(2) + ' kg/s');
        return 'garden oxygen riser ruptured: ' + L.kgps.toFixed(2) + ' kg/s into the Hub Garden';
      },
    });
  }
  JOBS.mist_start = (j) => {
    const m = S.fire.mist[j.key];
    if (m.flowing) { endJob(j, { status: 'done', note: 'fire.mist.' + j.key + ' discharging' }); return; }
    if (ops.clock.t - j.t0 > 10) endJob(j, { status: 'failed', error: { code: 'E-FIR-1005', detail: 'no flow' } });
  };
  JOBS.nh3_valve = (j) => {
    const n = S.nh3[j.id];
    if (Math.abs(n.valve - j.target) < 0.01) { endJob(j, { status: 'done', note: j.id + (j.target ? ' valves open' : ' valves closed') }); if (!j.target) raiseOnce('nh3iso:' + j.id + ':' + ops.clock.t, 'E-TOX-1104', j.id, 'isolate() command'); return; }
    if (ops.clock.t - j.t0 > 60) endJob(j, { status: 'failed', error: { code: 'E-TOX-1104', detail: 'valves did not complete the motion (no supply?)' } });
  };
  // Note: vent a sealed zone to space: software interlock on the seal, then the hull valve opens (overriding its own ΔP interlock) until the zone is below 5 kPa.
  JOBS.vent = (j) => {
    const v = S.bnd[j.valve], P = cP(comp(j.cid));
    const o = ops.op.get(j.op);
    if (o) o.progress = sat(1 - P / 88);
    if (P < 5) { endJob(j, { status: 'done', note: j.cid + ' vented to ' + P.toFixed(1) + ' kPa' }); return; }
    if (ops.clock.t - j.t0 > 20 && v.pos < 0.05) { raiseOnce('ventinc:' + j.op, 'E-FIR-1010', j.valve, 'vent valve did not open'); endJob(j, { status: 'failed', error: { code: 'E-FIR-1010', detail: j.valve + ' did not open (' + (bndPowered(BNDS[BIDX[j.valve]]) ? 'stalled' : 'no supply') + ')' } }); return; }
    if (ops.clock.t - j.t0 > 3600) endJob(j, { status: 'failed', error: { code: 'E-FIR-1010', detail: 'pressure ' + P.toFixed(1) + ' kPa after 1 h' } });
  };
  JOBS.repress = (j) => {
    const dp = Math.abs(cP(comp(j.cid)) - cP(comp(j.parent)));
    const d = S.bnd[j.damper];
    if (dp < 1 && d.pos > 0.95) { d.override = false; d.mode = 'auto'; endJob(j, { status: 'done', note: j.cid + ' equalised with ' + j.parent }); return; }
    if (ops.clock.t - j.t0 > 30 && d.pos < 0.05) { d.override = false; raiseOnce('repinc:' + j.op, 'E-FIR-1010', j.damper, 'damper did not open'); endJob(j, { status: 'failed', error: { code: 'E-FIR-1010', detail: j.damper + ' did not open' } }); return; }
    if (ops.clock.t - j.t0 > 3600) { d.override = false; endJob(j, { status: 'failed', error: { code: 'E-FIR-1010', detail: 'ΔP ' + dp.toFixed(1) + ' kPa after 1 h' } }); }
  };
  const HABDEF = {};
  function habKW(id, on, sb) { const m = S.hab[id].mode; return m === 'on' ? on : m === 'standby' ? sb : 0; }
  function habTick(dt) {
    for (const [id, h] of Object.entries(HABDEF)) {
      const d = REG.get(id);
      d.load.setDemand(habKW(id, h.kwOn, h.kwSb));
      if (S.hab[id].mode === 'on' && d.load.powered() && h.lpm > 0) { const T = S.water.tanks; const q = Math.min((h.lpm / 60) * dt, T['water.potable'].L); T['water.potable'].L -= q; T['water.grey'].L += q * 0.95; S.water.ledger.used += q; addVapour('atm.ring.s1', q * 0.05); }
    }
  }
  function addVapour(cid, kg) { const c = comp(cid); c.n[3] += kg / MW[3]; }
  // Note: C12-PLANT-A: the refuge mode is a register; the installed refuge_shelter / refuge_normal rules act on its edges (shield door, backup air, lighting).
  function setRefuge(v) {
    S.refuge.mode = v;
    return { note: 'refuge ' + v };
  }
  JOBS.multi_bnd = (j) => {
    const done = j.parts.every((p) => Math.abs(S.bnd[p].pos - j.target) < 1e-3);
    if (done) { endJob(j, { status: 'done', note: 'all parts ' + (j.target ? 'open' : 'closed') }); return; }
    // Note: C12-PLANT-A: the boundary program's software interlock withheld an opening part (interlock_held stamped after the command).
    const held = j.target ? j.parts.find((p) => fin(S.bnd[p].ilkT, -1) >= j.t0) : null;
    if (held) { endJob(j, { status: 'failed', error: { code: 'E-BND-0402', detail: held + ' held by the software interlock' + (S.bnd[held].ilkWhy ? ': ' + S.bnd[held].ilkWhy : '') } }); return; }
    const stalled = j.parts.filter((p) => S.bnd[p].stall || S.bnd[p].jam);
    if (stalled.length && ops.clock.t - j.t0 > 8) { endJob(j, { status: 'failed', error: { code: 'E-BND-0401', detail: stalled.join(', ') + ' stalled' } }); return; }
    if (ops.clock.t - j.t0 > 300) endJob(j, { status: 'failed', error: { code: 'E-BND-0405', detail: 'motion timeout' } });
  };
  // Note: C12-PLANT-A: sector isolation / restoration: entry of the installed isolate_sector / restore_sector procedures (both bounding gates as operands).
  function sectorEntry(sector, close, o) {
    const m = /^s?([1-6])$/.exec(String(sector || ''));
    if (!m) { reject(o, 'E-ATM-0306', 'unknown sector ' + sector); return; }
    const k = +m[1] - 1;
    aEntry(o, close ? 'plant.isolate_sector' : 'plant.restore_sector', { gate_a: 'bnd.gate_' + H.C.GATE_TAGS[2 * k], gate_b: 'bnd.gate_' + H.C.GATE_TAGS[2 * k + 1] }, close ? 'E-ATM-0306' : 'E-BND-0401');
  }
  // Note: C12-PLANT-A: completion monitors below serve operations restored from a pre-§12 save only.
  JOBS.isolation = (j) => {
    if (j.close) {
      if (j.gates.every((i) => gateSealed(i))) { endJob(j, { status: 'done', note: 'gates ' + j.gates.join(', ') + ' sealed' }); return; }
    } else if (j.parts.every((p) => Math.abs(S.bnd[p].pos - S.bnd[p].req) < 1e-3)) { endJob(j, { status: 'done', note: 'gates reopened' }); return; }
    const stalled = j.parts.filter((p) => S.bnd[p].stall || S.bnd[p].jam);
    if (stalled.length && ops.clock.t - j.t0 > 10) { raiseOnce('iso:' + j.op, 'E-ATM-0306', 'lss.eclss_a', stalled.join(', ') + ' not sealed'); endJob(j, { status: 'failed', error: { code: 'E-ATM-0306', detail: stalled.join(', ') + ' stalled' } }); return; }
    if (ops.clock.t - j.t0 > 400) endJob(j, { status: 'failed', error: { code: 'E-ATM-0306', detail: 'timeout' } });
  };
  function assignCircuit(bus, a, o) {
    const cid = refId(a.circuit), src = busKey(refId(a.source) || '');
    const c = S.circuits[cid];
    if (!c) { reject(o, 'E-PWR-0104', 'no circuit ' + cid); return; }
    if (!BUSES.includes(src)) { reject(o, 'E-PWR-0104', 'no bus ' + a.source); return; }
    if (c.name === 'main' || c.name === 'tie') { reject(o, 'E-PWR-0104', 'feeder circuits are not transferable'); return; }
    if (src !== c.bus && !TIE[c.bus].includes(src)) { reject(o, 'E-PWR-0104', src + ' is not tied to ' + cid); return; }
    if (c.source === src) { ops.op.update(o, { status: 'done', note: cid + ' already on ' + src }); return; }
    startJob(o, 'xfer', { cid, src, dur: 8 });
    c.xfer = src;
  }
  JOBS.xfer = (j) => {
    if (ops.clock.t - j.t0 < j.dur) return;
    const c = S.circuits[j.cid];
    if (!busEnergised(c.bus) && !busEnergised(j.src)) { c.xfer = null; endJob(j, { status: 'failed', error: { code: 'E-PWR-0104', detail: 'transfer switch has no control supply' } }); return; }
    c.source = j.src; c.xfer = null;
    endJob(j, { status: 'done', result: j.src, note: j.cid + ' fed from ' + j.src });
  };
  function pumpDef(id, o) {
    return {
      label: o.label, code: ['PUMP_CTL', 'PUMP_DRV'], sector: o.sector, room: o.room, subsystem: o.subsystem, host: o.host, groups: o.groups,
      power: { bus: o.bus, circuit: o.circuit, kW: o.kW, priority: o.subsystem === 'thermal' ? 1 : 2, heatLoop: o.heatLoop === undefined ? null : o.heatLoop },
      alive: () => REG.get(id).load.powered() && S.pumps[id].cond > 0,
      obs: { flow: o.flow, current: () => { const p = S.pumps[id]; if (!REG.get(id).load.powered()) return 0; if (p.cond <= 0 && Number.isFinite(p.seizedT)) return !p.stopped && ops.clock.t - p.seizedT < 5 ? (6 * o.kW * 1000) / 690 : 0; return (o.kW * Math.max(0.02, p.actual ** 3) * 1000) / 690; }, actual_speed: () => S.pumps[id].actual * 100, running: () => S.pumps[id].actual > 0.05, control_source: () => (S.pumps[id].refSel === 'local' ? 'local (hand)' : S.pumps[id].src || 'local') },
      settings: {
        speed: { get: () => fin(S.pumps[id].hand, S.pumps[id].local), set: (v) => { S.pumps[id].hand = clamp(fin(+v, 0), 0, 100); if (S.pumps[id].refSel === 'local') S.pumps[id].cmdT = ops.clock.t; } },
        reference: { get: () => S.pumps[id].refSel || 'remote', set: (v) => { const p = S.pumps[id]; if (p.refSel !== v) p.cmdT = ops.clock.t; p.refSel = v; if (v === 'local' && !Number.isFinite(p.hand)) p.hand = p.local; } },
        drive_request: { get: () => S.pumps[id].local, set: (v, op2) => driveRef(id, v, op2) },
      },
      calls: {
        start: (a, o2) => { S.pumps[id].stopped = false; S.pumps[id].cmdT = ops.clock.t; startJob(o2, 'pump_state', { id, run: true }); },
        stop: (a, o2) => { S.pumps[id].stopped = true; startJob(o2, 'pump_state', { id, run: false }); },
      },
      damage: (hit) => {
        // Note: VAL-INTEGRATOR (for VAL-BLUNT): a seized rotor stops at once and draws locked-rotor current until the class-10 overload trips it (< 10 s at 7.2 × Ie, taken as 5 s).
        if (hit.mechanism === 'seize') { const p = S.pumps[id]; p.cond = 0; p.actual = 0; p.seizedT = ops.clock.t; return id + ' seized (dry run)'; }
        if (impactLike(hit.mechanism) && hit.severity > 0.3) { S.pumps[id].cond = Math.max(0, S.pumps[id].cond - hit.severity); return id + ' damaged'; }
        return null;
      },
    };
  }
  // Note: C12-PLANT-E: one drive reference per pump (p.local), written by PUMP_CTL speed or PUMP_DRV drive_request; the writer is kept for control_source.
  function driveRef(id, v, o) {
    const p = S.pumps[id], v1 = clamp(fin(+v, 0), 0, 100);
    if (Math.abs(v1 - p.local) > 0.5) p.cmdT = ops.clock.t;
    p.local = v1;
    const org = o && o.origin;
    p.src = (org && (org.host || org.terminal)) || 'local';
  }
  JOBS.pump_state = (j) => {
    const p = S.pumps[j.id];
    if (j.run ? p.actual > 0.05 : p.actual < 0.02) { endJob(j, { status: 'done', note: j.id + (j.run ? ' running' : ' stopped') }); return; }
    if (ops.clock.t - j.t0 > 60) endJob(j, { status: 'failed', error: { code: j.id.startsWith('water') ? 'E-WTR-0503' : 'E-THM-0206', detail: j.id + ' did not reach ' + (j.run ? 'running' : 'stopped') } });
  };

  // ================================================================ fresh state
  function freshState() {
    const s = {
      v: 1, latch: {}, samples: {}, jobs: {}, loads: {}, circuits: {}, breakers: {}, ratings: {}, cables: {}, damageLog: [],
      power: { sun: 1, bus: {}, cbKW: {}, pvKW: 0, loadKW: 0, batKW: 0, fcKW: 0, mode: 'SUN', shedFrom: 5, shedReq: 5, olT: 0, capKW: 0, dem: [0, 0, 0, 0, 0], collapse: 0, mainOn: true, curtailKW: 0, regenKW: 0, deficitKW: 0, demandKW: 0 },
      ctlPower: { shed_soc: 25, fc_mode: 'auto' },
      gen: {}, stores: {}, hosts: {}, ctl: {}, thermal: {}, radiators: {}, pumps: {}, thermalDev: {},
      hx: { a: { cond: 1 }, b: { cond: 1 }, c: { cond: 1 }, d: { cond: 1 } },
      comp: {}, bnd: {}, locks: {}, eclss: {}, stores2: {}, atmo: { fanMix: 0.7, ventedKg: 0, leak0: {}, dpdtAcc: 0, gardenSetKPa: 80, gardenPpO2: 19, links: 0, bsrc: {}, bsum: {} },
      water: { tanks: {}, soil: 0.55 * SOIL_CAP, dripPos: 0.4, mistPos: 0, irrigation_rate: 26, misting_schedule: 'standard', fountain_schedule: 'on', irrigation_mode: 'auto', valves: {}, fountainSched: true, irrFlow: 0, dripFlow: 0, mistFlow: 0, treatFlow: 0, lastMist: 0, ledger: { used: 0, treated: 0, brine: 0, irrigated: 0, drained: 0, evaporated: 0, condensed: 0, humidified: 0, leakedVapour: 0, overflow: 0, fireWater: 0, fireLost: 0, leaked: 0 } },
      lights: {}, optics: {}, bio: { fanReq: 1, fanN: 1, health: 0.92, dli: 13, cropDli: 26, crop: 0.95, care_routine: 'standard', stress: 'none', gpp: 0, resp: 0, et: 0, soilStressFree: 1 },
      radmon: {}, refuge: { mode: 'normal' }, hab: { 'habitat.galley': { mode: 'standby' }, 'habitat.hygiene': { mode: 'standby' }, 'habitat.laundry': { mode: 'off' }, 'habitat.cabin_climate': { mode: 'standby' } },
      player: { health: 100, dose: 0, alive: true, comp: null, place: null, effects: [], lastHazard: null, cause: null, cohb: 0.5, mask: { worn: false, kind: null, remainingS: 0 }, carry: { pba: 0, ffr: 0, extinguisher: 0, spill_kit: 0, patch_kit: 0 } },
      fire: { seq: 0, list: [], fuel: {}, det: {}, zone: {}, mist: {}, trays: {}, dose: {}, faults: [], o2leak: {}, rng: null, nextFault: null, panel: { bat: 1, cond: 1 }, set: { vent_stop: true, mist_auto: true, auto_close_gates: false, confirm: 'two_signal', smoke_limit: 0.01, co_limit: 50, nh3_limit: 25 } },
      tox: { removed: { co: 0, soot: 0, nh3: 0 }, vented: { co: 0, soot: 0, nh3: 0 }, released: { nh3: 0 } },
      nh3: {}, gasline: { 'lss.o2_riser_garden': { valve: 'open' } }, stations: {},
      ship: { deadFor: 0, lost: null },
      acc: { slow: 0, loss: 0, th: 0, ec: 0, at: 0, tp: 0 },
    };
    for (const b of BUSES) s.power.bus[b] = { on: true, kW: 0, cond: 1 };
    // Note: G16: emergency release unit per gate: ch battery fraction, n releases so far, hold = clock time until which the leaf is held open, cyc = a release cycle is running, last = last attempt.
    s.grel = {};
    for (let k = 0; k < NG; k++) s.grel[k] = { ch: 1, n: 0, hold: -1e9, cyc: false, last: null };
    for (let k = 0; k < 6; k++) s.gen['power.pv.s' + (k + 1)] = { out: 0, cond: 1 };
    s.gen['power.fuel_cell'] = { out: 0, cond: 1, reactant: 0.9, run: 0, mode: 'auto', runReq: false };
    for (const sid of ['power.store_a', 'power.store_b']) s.stores[sid] = { kWh: 0.9 * STORE_KWH, kw: 0, charge_limit: 95, priority: sid.endsWith('a') ? 1 : 2, cond: 1, T: 22 };
    for (const id of Object.keys(HOSTS)) s.hosts[id] = { ups: 1, cond: 1 };
    for (const k of Object.keys(LOOPS)) {
      // Note: controllers count as booted at the clock boot (t = -H.C.RUN_EPOCH_SHIFT_S, E-005) so they regulate through the pre-roll.
      s.ctl['thermal.controller_' + k] = { pump_speed: 80, setpoint: 16, high_temp_trip: k === 'b' ? 48 : 60, trip_enabled: true, mode: 'regulate', config_source: k === 'b' ? 'records.thermal_loop_b.baseline' : 'records.thermal_loop_' + k + '.baseline', cond: 1, bootUntil: -H.C.RUN_EPOCH_SHIFT_S, restarts: 0 };
      s.thermal[k] = { Ts: 16, Tr: 20, bypass: 0.5, vreq: 0.5, coolant: LOOPS[k].mass, flow: 0, Q: 0, qRad: 0, tripped: false, relief: false };
      s.radiators['thermal.radiator_' + k] = { cond: 1, leak: 0, leakLeft: 0, Tp: 18, punctures: 0 };
      s.pumps['thermal.pump_' + k] = { actual: 0.8, cmd: 80, local: 80, master: 'thermal.controller_' + k, stopped: false, hold: false, cond: 1, kW: LOOPS[k].pumpKW };
    }
    for (const c of COMPS) {
      const T = (c.env === 'garden' ? 23 : 22) + K0;
      const p = gasInit(c.env, T);
      s.comp[c.id] = { id: c.id, T, n: p.map((x) => (x * 1000 * c.V) / (RG * T)), breach: 0, leakAlarm: false, x: [0, 0, 0] };
    }
    // Note: HAZ-SIM state: zone fuel inventories, mist systems, trays, ammonia lines, oxygen leaks, station inventories.
    for (const z of ZLIST) {
      s.fire.fuel[z.cid] = FUEL[z.fuel].kgm2 * z.area;
      if (z.mist) s.fire.mist[z.key] = { mode: 'auto', on: false, auto: false, flowing: false, flow: 0, used: 0, soak: 600, t0: null, quietSince: null, cond: 1 };
      if (z.kind !== 'pipe') s.fire.trays['power.cable.' + z.key + '.tray'] = { ins: 1, faulted: false };
    }
    for (const [k, D] of Object.entries(NH3_LINES)) s.nh3['thermal.nh3_line_' + k] = { inv: D.inv0, trapped: NH3_TRAP * D.inv0, valve: 1, isolate: false, auto_isolate: 'release', holeIn: 0, holeOut: 0, stressIn: 0, stressOut: 0, ann: 100, released: 0, relief: false, P: 800 };
    s.fire.o2leak['lss.o2_store'] = { kgps: 0, comp: 'atm.room.eclss', pos: ZBY['atm.room.eclss'] ? ZBY['atm.room.eclss'].center : null, flowing: false, lostKg: 0 };
    { const th = C.SPOKE_THETA[4] + 10 / C.GARDEN_RHO0; s.fire.o2leak['lss.o2_riser_garden'] = { kgps: 0, comp: 'atm.garden', pos: [C.GARDEN_RHO0 * Math.cos(th), 6, C.GARDEN_RHO0 * Math.sin(th)], flowing: false, lostKg: 0 }; }
    for (const st of STATIONS) s.stations[st.id] = Object.assign({}, st.inv);
    // Note: baseline seal leakage ≈ 4 t air/day for the whole envelope, split by volume share.
    const Vtot = COMPS.reduce((a, c) => a + c.V, 0);
    for (const c of COMPS) s.atmo.leak0[c.id] = /^atm\.lock/.test(c.id) ? 1e-7 : 2.8e-4 * (c.V / Vtot);
    for (const b of BNDS) s.bnd[b.id] = bndInit(b);
    for (const k of LOCK_KEYS) s.locks[k] = { seq: null, last: null, n: 0, cycles: 0, pumpedKg: 0, ventedKg: 0, pump: { cmd: 0, actual: 0, local: 0, stopped: false, cond: 1, f: 1 } };
    for (const id of Object.keys(ECLSS)) s.eclss[id] = { mode: id === 'lss.eclss_a' ? 'on' : 'auto', o2_setpoint: 24, pressure_setpoint: 88, fan_speed: 70, cond: 1, processing: false, P: 88, o2: 0.24, co2: 0.1, rh: 0.42, T: 22, served: [], st: { n2: true, o2: true, co2: true, h2o: true } };
    s.stores2 = { 'lss.n2_store': { kg: 1.8e7, cap: 2e7 }, 'lss.o2_store': { kg: 4e5, cap: 5e5 }, 'lss.co2_bank': { kg: 1.2e5, cap: 5e5 }, 'thermal.coolant_reserve': { kg: 12000, cap: 15000 } };
    for (const [id, t] of Object.entries(TANKS)) s.water.tanks[id] = { L: t.init };
    s.water.valves['water.treatment'] = { enabled: true, out: 0 };
    for (let k = 0; k < 12; k++) s.water.valves['water.mast_' + String(k).padStart(2, '0')] = { enabled: true, out: 0 };
    s.pumps['water.pump_irrigation'] = { actual: 1, cmd: 100, local: 100, master: 'ctl.water', stopped: false, hold: false, cond: 1, kW: 120 };
    s.pumps['water.pump_transfer'] = { actual: 0, cmd: 0, local: 0, master: null, stopped: false, hold: false, cond: 1, kW: 15 };
    // Note: FIX-F5: garden water cycle at its design steady state; spring lift pumps and river boosters running.
    s.water.cyc = freshCycle(); Object.assign(s.water.ledger, { dew: 0, fountainEvap: 0, surfaceEvap: 0 });
    for (let k = 0; k < 6; k++) s.pumps['water.spring_pump_' + k] = { actual: 1, cmd: 100, local: 100, master: 'ctl.water', stopped: false, hold: false, cond: 1, kW: 30 };
    for (let b = 0; b < 3; b++) s.pumps['water.river_booster_' + b] = { actual: 1, cmd: 100, local: 100, master: 'ctl.water', stopped: false, hold: false, cond: 1, kW: Math.ceil(GW.boosterKW) };
    for (let k = 0; k < 6; k++) s.pumps['water.fountain_' + k] = { actual: 1, cmd: 100, local: 100, master: 'ctl.water', stopped: false, hold: false, cond: 1, kW: 6 };
    for (const [id, Lp] of Object.entries(LIGHTS)) s.lights[id] = { level: Lp.level || 100, schedule: Lp.sched, req: NaN, out: 0, cond: 1, nat: 0, normal: 0 };
    for (const id of ['optics.primary_mirror', 'optics.ring_mirror']) s.optics[id] = { mode: 'schedule', pos: shipLight(ops.clock.shipHour()), req: NaN, delivered: 1, err: 0, cond: 1 };
    for (let k = 0; k < 6; k++) s.optics['optics.shutters_s' + (k + 1)] = { mode: 'park', pos: 0, req: 0, delivered: 0, err: 0, cond: 1 };
    for (const id of ['rad.mon.core', 'rad.mon.garden', 'rad.mon.hull', 'rad.mon.s1', 'rad.mon.s2', 'rad.mon.s3', 'rad.mon.s4', 'rad.mon.s5', 'rad.mon.s6']) s.radmon[id] = { rate: 0, acc: 0, alarm_threshold: id === 'rad.mon.hull' ? 1000 : 100, cond: 1, sat: false };
    return s;
  }

  // ================================================================ save merge
  // Note: a save from an older build may lack nested fields; merging over fresh defaults keeps them finite instead of NaN forever (notes/ops-closure.md).
  const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  const jclone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const pick = (o, keys) => { const r = {}; if (isObj(o)) for (const k of keys) if (o[k] !== undefined) r[k] = o[k]; return r; };
  // Note: fresh-empty maps whose entries have a known shape get a per-entry default; other dynamic maps (jobs, samples, latch, cables) are taken as saved.
  const ENTRY_DEFAULT = {
    loads: (id, prev) => Object.assign({ kW: 1, demand: 1, priority: 3, circuit: LOADS.has(id) ? LOADS.get(id).circuit : null, powered: true, shed: false, rideMs: 1000 }, pick(prev && prev.loads && prev.loads[id], ['kW', 'priority', 'circuit', 'rideMs', 'rateKW'])),
    breakers: () => ({ state: 'closed', trips: 0, fault: false, lastTrip: null, heat: 0 }),
    circuits: (id, prev) => Object.assign({ xfer: null }, pick(prev && prev.circuits && prev.circuits[id], ['bus', 'name', 'source'])),
    thermalDev: (id, prev) => Object.assign({ heatKW: 0, T: 20, cond: 1 }, pick(prev && prev.thermalDev && prev.thermalDev[id], ['heatKW', 'T', 'cond'])),
  };
  // Note: fresh number → saved finite number (JSON null is a NaN that was saved); fresh string/bool → same type or null; fresh null → anything saved.
  function mergeVal(b, s, key, prev, top) {
    if (s === undefined) return b;
    if (b === null || b === undefined) return jclone(s);
    if (typeof b === 'number') { if (typeof s === 'number' && Number.isFinite(s)) return s; if (mergeBad && !(s === null && !Number.isFinite(b)) && mergeBad.length < 64) mergeBad.push(key); return b; }
    if (typeof b === 'string' || typeof b === 'boolean') return typeof s === typeof b || s === null ? s : b;
    if (Array.isArray(b)) {
      if (!Array.isArray(s)) return b;
      if (!b.length) return jclone(s);
      const out = s.map((v, i) => (i < b.length ? mergeVal(b[i], v, key) : jclone(v)));
      for (let i = s.length; i < b.length; i++) out.push(b[i]);
      return out;
    }
    if (!isObj(b) || !isObj(s)) return b;
    const bk = Object.keys(b);
    const out = {};
    if (!bk.length) {
      const def = top ? ENTRY_DEFAULT[key] : null;
      for (const k of Object.keys(s)) out[k] = def && isObj(s[k]) ? mergeVal(def(k, prev), s[k], key + '.' + k) : jclone(s[k]);
      return out;
    }
    // Note: an id map (every fresh value an object) drops ids of removed equipment; a record keeps extra saved fields (runtime-optional state such as bnd.pres, ship.unsurvFor).
    // Note: saved key order first, so a same-build round trip is byte-identical.
    const idMap = bk.every((k) => isObj(b[k]));
    for (const k of Object.keys(s)) {
      if (k in b) out[k] = mergeVal(b[k], s[k], key + '.' + k);
      else if (!idMap && s[k] !== undefined) out[k] = jclone(s[k]);
    }
    for (const k of bk) if (!(k in out)) out[k] = b[k];
    return out;
  }
  let mergeBad = null;
  function mergeSaved(fresh, d, prev) {
    const out = {};
    mergeBad = [];
    try {
      for (const k of Object.keys(d)) if (k in fresh) out[k] = mergeVal(fresh[k], d[k], k, prev, true);
      for (const k of Object.keys(fresh)) if (!(k in out)) out[k] = fresh[k];
    } finally {
      // Note: a saved null/non-number where a number belongs is a NaN written by an earlier run: reported (a missing field from an older build is not).
      if (mergeBad.length) H.error('plant model fault: save had ' + mergeBad.length + (mergeBad.length >= 64 ? '+' : '') + ' non-finite numbers (' + mergeBad.slice(0, 4).join(', ') + '); fresh defaults used');
      mergeBad = null;
    }
    // Note: top-level keys unknown to this build are ignored.
    return out;
  }

  // ================================================================ C12-PLANT-E: installed plant programs (power, thermal, lighting, garden)
  // Note: loop k's controller I/O (pump drive port, sensors, bypass valve, interlock) hangs on its own input/output cards: leaf edges to thermal.controller_k only, so the local program keeps its plant when the uplink is cut and no path bypasses the service conduit.
  function registerLoopIO(k, Lp, cid, pid) {
    const base = { sector: Lp.sector, room: Lp.room, subsystem: 'thermal', host: cid, groups: ['thermal.io.' + k], docTerminal: 'doc.thermal', noNet: true };
    const card = () => ops.equip.alive(cid);
    const L = () => S.thermal[k];
    addDev(pid + '.drive', Object.assign({}, base, {
      label: 'Loop ' + k.toUpperCase() + ' pump drive (controller port)', code: 'PUMP_DRV',
      alive: () => REG.get(pid).load.powered() && S.pumps[pid].cond > 0,
      obs: { running: () => S.pumps[pid].actual > 0.05, actual_speed: () => S.pumps[pid].actual * 100, current: () => (REG.get(pid).load.powered() ? (Lp.pumpKW * Math.max(0.02, S.pumps[pid].actual ** 3) * 1000) / 690 : 0) },
      settings: { drive_request: { get: () => S.pumps[pid].local, set: (v, o) => driveRef(pid, v, o) } },
    }));
    addDev('thermal.loop_' + k + '.supply_sensor', Object.assign({}, base, { label: 'Loop ' + k.toUpperCase() + ' supply temperature sensor', code: 'TEMP_SENSOR', alive: card, obs: { value: () => L().Ts } }));
    addDev('thermal.loop_' + k + '.outlet_sensor', Object.assign({}, base, { label: 'Loop ' + k.toUpperCase() + ' outlet temperature sensor', code: 'TEMP_SENSOR', alive: card, obs: { value: () => L().Tr } }));
    addDev('thermal.loop_' + k + '.flow_sensor', Object.assign({}, base, { label: 'Loop ' + k.toUpperCase() + ' flow meter', code: 'FLOW_SENSOR', alive: card, obs: { value: () => L().flow } }));
    addDev('thermal.loop_' + k + '.bypass_valve', Object.assign({}, base, {
      label: 'Loop ' + k.toUpperCase() + ' radiator bypass valve', code: 'VLV_DRV',
      alive: () => card() && REG.get('thermal.loop_' + k).load.powered(),
      obs: { position: () => L().bypass * 100 },
      settings: { position_request: { get: () => fin(L().vreq, L().bypass) * 100, set: (v) => { L().vreq = sat(fin(+v, 0) / 100); } } },
    }));
    addDev('thermal.loop_' + k + '.interlock', Object.assign({}, base, {
      label: 'Loop ' + k.toUpperCase() + ' protected-equipment supply interlock', code: 'ILK_DRV', alive: card,
      obs: { open: () => !!L().tripped },
      settings: { open_request: { get: () => !!L().tripped, set: (v, o) => { setInterlock(k, !!v, (o && o.origin && o.origin.host) || cid); } } },
    }));
  }
  function wireLoopIO() {
    for (const k of LOOP_KEYS) {
      const cid = 'thermal.controller_' + k;
      for (const io of ['thermal.pump_' + k + '.drive', 'thermal.loop_' + k + '.supply_sensor', 'thermal.loop_' + k + '.outlet_sensor', 'thermal.loop_' + k + '.flow_sensor', 'thermal.loop_' + k + '.bypass_valve', 'thermal.loop_' + k + '.interlock']) ops.net.edge({ a: cid, b: io, kind: 'data' });
    }
  }
  // Note: true when the interpreter can run CONTROLLER source (tested once on a probe text, not a flag guess).
  let ctlSupport = null;
  function controllerSupport() {
    if (ctlSupport !== null) return ctlSupport;
    const Lg = ops.lang, P = ops.prog;
    if (!Lg || typeof Lg.parse !== 'function' || !P || typeof P.install !== 'function') return false;
    try { const r = Lg.parse('CONTROLLER probe\n\nRATE 1 Hz\n\nSTEPS\n  010  LOG "probe"\nEND'); ctlSupport = !!(r && r.ok && r.ast && (r.ast.kind === 'controller' || r.ast.kind === 'CONTROLLER')); } catch (e) { ctlSupport = false; }
    return ctlSupport;
  }
  const PLANT_PROGRAMS = [];
  // Note: installs every plant program that the program store lacks (fresh run, or a save from before §12); an installed revision (incl. the player's) is never replaced.
  function installPrograms() {
    if (!controllerSupport()) return [];
    const out = [];
    for (const d of PLANT_PROGRAMS.concat(controlPrograms())) {
      let have = null;
      try { have = ops.prog.get(d.id); } catch (e) { have = null; }
      if (have) { if (typeof ops.prog.upgradeFactory === 'function') ops.prog.upgradeFactory(Object.assign({ by: 'installation record' }, d)); continue; }
      try { const r = ops.prog.install(Object.assign({ terminals: [], by: 'installation record' }, d)); if (r && r.ok === false) H.warn('plant: install ' + d.id + ' refused'); else out.push(d.id); } catch (e) { H.warn('plant: install ' + d.id + ' threw ' + e.message); }
    }
    return out;
  }
  const PL = (lines) => lines.join('\n');
  function thmLoopSource(k) {
    return PL([
      'CONTROLLER thm_loop_' + k,
      '',
      'RATE 2 s',
      '',
      'SETTINGS',
      '  ctl       : THM_CTL     = thermal.controller_' + k,
      '  pump      : PUMP_DRV    = thermal.pump_' + k + '.drive',
      '  bypass    : VLV_DRV     = thermal.loop_' + k + '.bypass_valve',
      '  supply    : TEMP_SENSOR = thermal.loop_' + k + '.supply_sensor',
      '  outlet    : TEMP_SENSOR = thermal.loop_' + k + '.outlet_sensor',
      '  interlock : ILK_DRV     = thermal.loop_' + k + '.interlock',
      '  gain      : FRACTION    = 4 %',
      '',
      'STEPS',
      '  010  READ ctl.pump_speed INTO speed',
      '',
      '  020  SET  pump.drive_request',
      '         VALUE speed',
      '',
      '  030  READ ctl.mode INTO mode',
      '',
      '  040  IF mode = "fixed"',
      '  050    SET  bypass.position_request',
      '           VALUE 100 %',
      '       ELSE',
      '  060    READ ctl.setpoint INTO setpoint',
      '  070    READ supply.value INTO supply_t',
      '  080    READ bypass.position INTO opening',
      '  090    SET  bypass.position_request',
      '           VALUE clamp(opening + gain * ((supply_t - setpoint) / 1 degC), 0 %, 100 %)',
      '       ENDIF',
      '',
      '  100  READ ctl.trip_enabled INTO armed',
      '',
      '  110  IF armed = TRUE',
      '  120    READ ctl.high_temp_trip INTO trip',
      '  130    READ outlet.value INTO outlet_t',
      '  140    IF outlet_t > trip',
      '  150      SET  interlock.open_request',
      '             VALUE TRUE',
      '         ENDIF',
      '       ELSE',
      '  160    SET  interlock.open_request',
      '           VALUE FALSE',
      '       ENDIF',
      'END',
    ]);
  }
  const POWER_MGMT = PL([
    'CONTROLLER power_management',
    '',
    'RATE 1 Hz',
    '',
    'SETTINGS',
    '  mgmt    : PWR_CTL  = ctl.power',
    '  panel   : SHED_CTR = power.load_shed',
    '  cell    : PWR_GEN  = power.fuel_cell',
    '  starter : GEN_DRV  = power.fuel_cell',
    '  low_soc : FRACTION = 10 %',
    '  dark    : FRACTION = 50 %',
    '  margin  : NUM      = 0.98',
    '',
    'STEPS',
    '  010  READ mgmt.shed_soc INTO shed_soc',
    '  020  READ panel.storage_charge INTO soc',
    '  030  READ panel.irradiance INTO sun',
    '  040  READ panel.supply_capacity INTO capacity',
    '  050  READ panel.demand_p1 INTO d1',
    '  060  READ panel.demand_p2 INTO d2',
    '  070  READ panel.demand_p3 INTO d3',
    '  080  READ panel.demand_p4 INTO d4',
    '',
    '  090  LET level = 5',
    '  100  IF sun < dark AND soc < shed_soc',
    '  110    LET level = 4',
    '       ENDIF',
    '  120  IF sun < dark AND soc < low_soc',
    '  130    LET level = 3',
    '       ENDIF',
    '  140  IF d1 + d2 + d3 + d4 > capacity',
    '  150    LET level = min(level, 4)',
    '       ENDIF',
    '  160  IF d1 + d2 + d3 > capacity',
    '  170    LET level = min(level, 3)',
    '       ENDIF',
    '  180  IF d1 + d2 > capacity',
    '  190    LET level = min(level, 2)',
    '       ENDIF',
    '  200  IF d1 > capacity',
    '  210    LET level = 1',
    '       ENDIF',
    '',
    '  220  SET  panel.shed_from',
    '         VALUE level',
    '',
    '  230  READ mgmt.fc_mode INTO station_mode',
    '  240  READ cell.mode INTO cell_mode',
    '  250  READ panel.pv_output INTO pv',
    '  260  LET run = FALSE',
    '  270  IF cell_mode = "on" OR station_mode = "on"',
    '  280    LET run = TRUE',
    '       ENDIF',
    '  290  IF cell_mode = "auto" AND station_mode <> "off" AND pv < (d1 + d2 + d3 + d4) * margin',
    '  300    LET run = TRUE',
    '       ENDIF',
    '',
    '  310  SET  starter.run_request',
    '         VALUE run',
    'END',
  ]);
  PLANT_PROGRAMS.push({ id: 'plant.power_management', name: 'power_management', host: 'ctl.power', subsystem: 'power', terminals: ['term.power.prog'], rev: 1, text: POWER_MGMT, label: 'Load shedding and fuel-cell dispatch' });
  // Note: one lighting controller per area; the schedule and level registers of its LGT_CTL select the curve, the dimmer (LAMP_DRV) gets the result.
  function lightingSource(id) {
    const n = id.slice(9);
    return PL([
      'CONTROLLER lighting_' + n,
      '',
      'RATE 0.25 Hz',
      '',
      'SETTINGS',
      '  area  : LGT_CTL    = ' + id,
      '  lamps : LAMP_DRV   = ' + id,
      '  clock : CLK_SENSOR = ctl.lighting',
      '  night : FRACTION   = 40 %',
      '',
      'STEPS',
      '  010  READ area.schedule INTO schedule',
      '  020  READ area.level INTO full',
      '  030  READ clock.ship_hour INTO h',
      '',
      '  040  LET rise = clamp((h - 6) / 1.5, 0, 1)',
      '  050  LET fall = clamp((h - 19.5) / 1.5, 0, 1)',
      '  060  LET day = rise * rise * (3 - 2 * rise) * (1 - fall * fall * (3 - 2 * fall))',
      '  070  LET demand = 0 %',
      '',
      '  080  IF schedule = "ship_day"',
      '  090    READ lamps.daylight INTO natural',
      '  100    LET demand = max(night * (1 - day), clamp(day * 100 % - natural, 0 %, 100 %))',
      '       ENDIF',
      '  110  IF schedule = "always"',
      '  120    LET demand = 100 %',
      '       ENDIF',
      '  130  IF schedule = "night_only"',
      '  140    LET demand = (1 - day) * 100 %',
      '       ENDIF',
      '  150  IF schedule = "crop_16h" AND h >= 6 AND h < 22',
      '  160    LET demand = 100 %',
      '       ENDIF',
      '  170  IF schedule = "crop_12h" AND h >= 7 AND h < 19',
      '  180    LET demand = 100 %',
      '       ENDIF',
      '',
      '  190  SET  lamps.level_request',
      '         VALUE demand * (full / 100 %)',
      'END',
    ]);
  }
  const lightProg = (id) => 'plant.lighting_' + id.slice(9);
  for (const id of Object.keys(LIGHTS)) PLANT_PROGRAMS.push({ id: lightProg(id), name: 'lighting_' + id.slice(9), host: 'ctl.lighting', subsystem: 'lighting', terminals: [], rev: 1, text: lightingSource(id), label: 'Lighting schedule ' + LIGHTS[id].area + (id === 'lighting.crop_bays' ? ' (crop light)' : '') });
  // Note: motorised optics: mirrors follow the ship day in 'schedule' (edge-on at ship night), shutters deploy only on 'deploy'.
  const SHUTTERS = [1, 2, 3, 4, 5, 6];
  const OPTICS_SRC = PL([
    'CONTROLLER optics_schedule',
    '',
    'RATE 0.25 Hz',
    '',
    'SETTINGS',
    '  clock     : CLK_SENSOR = ctl.lighting',
    '  primary   : OPT_CTL    = optics.primary_mirror',
    '  primary_d : OPT_DRV    = optics.primary_mirror',
    '  ring      : OPT_CTL    = optics.ring_mirror',
    '  ring_d    : OPT_DRV    = optics.ring_mirror',
  ].concat(SHUTTERS.map((k) => '  shut_' + k + '    : OPT_CTL    = optics.shutters_s' + k), SHUTTERS.map((k) => '  shut_' + k + '_d  : OPT_DRV    = optics.shutters_s' + k), [
    '',
    'STEPS',
    '  010  READ clock.ship_hour INTO h',
    '  020  LET rise = clamp((h - 6) / 1.5, 0, 1)',
    '  030  LET fall = clamp((h - 19.5) / 1.5, 0, 1)',
    '  040  LET day = rise * rise * (3 - 2 * rise) * (1 - fall * fall * (3 - 2 * fall))',
    '',
  ], ...[['primary', 50], ['ring', 100]].map(([m, n]) => [
    '  ' + String(n + 0).padStart(3, '0') + '  READ ' + m + '.mode INTO ' + m + '_mode',
    '  ' + String(n + 10).padStart(3, '0') + '  LET ' + m + '_target = day * 100 %',
    '  ' + String(n + 20).padStart(3, '0') + '  IF ' + m + '_mode = "open"',
    '  ' + String(n + 30).padStart(3, '0') + '    LET ' + m + '_target = 100 %',
    '       ENDIF',
    '  ' + String(n + 40).padStart(3, '0') + '  IF ' + m + '_mode = "park"',
    '  ' + String(n + 41).padStart(3, '0') + '    LET ' + m + '_target = 0 %',
    '       ENDIF',
    '  ' + String(n + 42).padStart(3, '0') + '  SET  ' + m + '_d.position_request',
    '         VALUE ' + m + '_target',
    '',
  ]), ...SHUTTERS.map((k) => [
    '  ' + String(140 + 10 * k).padStart(3, '0') + '  READ shut_' + k + '.mode INTO mode_' + k,
    '  ' + String(142 + 10 * k).padStart(3, '0') + '  IF mode_' + k + ' = "deploy"',
    '  ' + String(144 + 10 * k).padStart(3, '0') + '    SET  shut_' + k + '_d.position_request',
    '           VALUE 100 %',
    '       ELSE',
    '  ' + String(146 + 10 * k).padStart(3, '0') + '    SET  shut_' + k + '_d.position_request',
    '           VALUE 0 %',
    '       ENDIF',
  ]), ['END']));
  PLANT_PROGRAMS.push({ id: 'plant.optics_schedule', name: 'optics_schedule', host: 'ctl.lighting', subsystem: 'lighting', terminals: [], rev: 1, text: OPTICS_SRC, label: 'Mirror schedule and debris shutters' });
  // Note: garden irrigation: pump speed, drip opening from the base rate and the soil-moisture trim, misting header from the mast schedule (linear 6 min ramps).
  const IRRIGATION_SRC = PL([
    'CONTROLLER garden_irrigation',
    '',
    'RATE 0.25 Hz',
    '',
    'SETTINGS',
    '  plant    : WTR_CTL    = water.controller',
    '  pump     : PUMP_DRV   = water.pump_irrigation',
    '  drip     : VLV_DRV    = water.drip_valve',
    '  mist     : VLV_DRV    = water.mist_header',
    '  clock    : CLK_SENSOR = ctl.water',
    '  capacity : FLOW       = 65 L/s',
    '  target   : FRACTION   = 55 %',
    '  trim     : NUM        = 10',
    '  ramp     : NUM        = 0.1',
    '',
    'STEPS',
    '  010  READ plant.irrigation_mode INTO mode',
    '  020  READ plant.irrigation_rate INTO rate',
    '  030  READ plant.soil_moisture INTO soil',
    '  040  LET factor = 1',
    '  050  IF mode = "auto"',
    '  060    LET factor = clamp(1 + trim * ((target - soil) / 100 %), 0, 2.5)',
    '       ENDIF',
    '  070  IF mode = "off"',
    '  080    SET  pump.drive_request',
    '           VALUE 0 %',
    '  090    SET  drip.position_request',
    '           VALUE 0 %',
    '       ELSE',
    '  100    SET  pump.drive_request',
    '           VALUE 100 %',
    '  110    SET  drip.position_request',
    '           VALUE clamp(rate * factor / capacity * 100 %, 0 %, 100 %)',
    '       ENDIF',
    '',
    '  120  READ plant.misting_schedule INTO schedule',
    '  130  READ clock.ship_hour INTO h',
    '  140  LET spray = 0',
    '  150  IF schedule = "continuous"',
    '  160    LET spray = 0.6',
    '       ENDIF',
    '  170  IF schedule = "standard" OR schedule = "dawn"',
    '  180    LET spray = max(spray, 0.85 * min(clamp((h - 4.6) / ramp, 0, 1), clamp((5.5 - h) / ramp, 0, 1)))',
    '       ENDIF',
    '  190  IF schedule = "standard"',
    '  200    LET spray = max(spray, 0.5 * min(clamp((h - 12.2) / ramp, 0, 1), clamp((12.7 - h) / ramp, 0, 1)))',
    '  210    LET spray = max(spray, 1.0 * min(clamp((h - 16.8) / ramp, 0, 1), clamp((17.6 - h) / ramp, 0, 1)))',
    '       ENDIF',
    '  220  SET  mist.position_request',
    '         VALUE spray * 100 %',
    'END',
  ]);
  PLANT_PROGRAMS.push({ id: 'plant.garden_irrigation', name: 'garden_irrigation', host: 'ctl.water', subsystem: 'garden', terminals: ['term.water.prog', 'term.garden.prog'], rev: 1, text: IRRIGATION_SRC, label: 'Garden drip irrigation and misting schedule' });
  const FOUNTAIN_SRC = PL([
    'CONTROLLER fountain_schedule',
    '',
    'RATE 0.25 Hz',
    '',
    'SETTINGS',
    '  plant : WTR_CTL          = water.controller',
    '  clock : CLK_SENSOR       = ctl.water',
    '  pumps : GROUP<PUMP_DRV>  = water.fountains',
    '  speed : FRACTION         = 100 %',
    '',
    'STEPS',
    '  010  READ plant.fountain_schedule INTO schedule',
    '  020  READ clock.ship_hour INTO h',
    '  030  LET request = speed',
    '  040  IF schedule = "off"',
    '  050    LET request = 0 %',
    '       ENDIF',
    '  060  IF schedule = "evening" AND (h < 17.5 OR h >= 20)',
    '  070    LET request = 0 %',
    '       ENDIF',
    '  080  IF schedule = "dawn" AND (h < 5 OR h >= 7)',
    '  090    LET request = 0 %',
    '       ENDIF',
    '  100  EACH p IN pumps',
    '  110    SET  p.drive_request',
    '           VALUE request',
    '       ENDEACH',
    'END',
  ]);
  PLANT_PROGRAMS.push({ id: 'plant.fountain_schedule', name: 'fountain_schedule', host: 'ctl.water', subsystem: 'garden', terminals: ['term.water.prog', 'term.garden.prog'], rev: 1, text: FOUNTAIN_SRC, label: 'Fountain recirculation schedule' });
  const WATER_CYCLE_SRC = PL([
    'CONTROLLER garden_water_cycle',
    '',
    'RATE 0.25 Hz',
    '',
    'SETTINGS',
    '  springs  : GROUP<PUMP_DRV> = water.springs',
    '  boosters : GROUP<PUMP_DRV> = water.river',
    '  lift     : FRACTION        = 100 %',
    '  current  : FRACTION        = 100 %',
    '',
    'STEPS',
    '  010  EACH p IN springs',
    '  020    SET  p.drive_request',
    '           VALUE lift',
    '       ENDEACH',
    '  030  EACH b IN boosters',
    '  040    SET  b.drive_request',
    '           VALUE current',
    '       ENDEACH',
    'END',
  ]);
  PLANT_PROGRAMS.push({ id: 'plant.garden_water_cycle', name: 'garden_water_cycle', host: 'ctl.water', subsystem: 'water', terminals: ['term.water.prog', 'term.garden.prog'], rev: 1, text: WATER_CYCLE_SRC, label: 'Spring lift pumps and river boosters' });
  PLANT_PROGRAMS.push({ id: 'plant.garden_aeration', name: 'garden_aeration', host: 'ctl.garden', subsystem: 'garden', terminals: ['term.garden.prog'], rev: 1, label: 'Garden circulation fans', text: PL([
    'CONTROLLER garden_aeration',
    '',
    'RATE 0.25 Hz',
    '',
    'SETTINGS',
    '  fans  : FAN_DRV  = garden.fans',
    '  speed : FRACTION = 100 %',
    '',
    'STEPS',
    '  010  SET  fans.speed_request',
    '         VALUE speed',
    'END',
  ]) });
  // Note: manual entry points for the physical plant controls placed by 95 (breaker buttons, source selector, pump service selectors, crop light switch), each with its BINDING.
  const opProc = (name, dev, type, def, member, limit, doc) => PL([
    'PROCEDURE ' + name,
    '',
    'SETTINGS',
    '  ' + dev + ' : ' + type + ' = ' + def,
    '  limit : DURATION = ' + limit,
    '',
    'STEPS',
    '  010  ' + dev + '.' + member,
    '         RESULT ' + doc,
    '',
    '  020  WAIT  ' + doc + '.done',
    '         TIMEOUT limit',
    'END',
  ]);
  PLANT_PROGRAMS.push({ id: 'plant.breaker_close', name: 'breaker_close', kind: 'procedure', host: 'ctl.power', subsystem: 'power', terminals: ['term.power.prog'], rev: 1, label: 'Close a breaker (CLOSE button)', text: opProc('breaker_close', 'breaker', 'PWR_CB', 'power.cb.s4.hull', 'close', '5 s', 'closing') });
  PLANT_PROGRAMS.push({ id: 'plant.breaker_open', name: 'breaker_open', kind: 'procedure', host: 'ctl.power', subsystem: 'power', terminals: ['term.power.prog'], rev: 1, label: 'Open a breaker (OPEN button)', text: opProc('breaker_open', 'breaker', 'PWR_CB', 'power.cb.s4.hull', 'open', '5 s', 'opening') });
  const bindSrc = (name, control, event, proc, operands, repeat) => PL(['BINDING ' + name, '  ON      ' + control + ' ' + event, '  RUN     ' + proc].concat(operands.map((o) => '            ' + o), ['  REPEAT  ' + repeat, 'END']));
  for (const cb of ['power.cb.s4.hull', 'power.cb.s6.hull', 'power.cb.s4.main', 'power.cb.s4.tie', 'power.cb.s3.tie']) {
    const tag = cb.slice(9).replace('.', '_');
    for (const [act, proc] of [['close', 'breaker_close'], ['open', 'breaker_open']]) PLANT_PROGRAMS.push({ id: 'plant.bind.cb_' + tag + '_' + act, name: 'cb_' + tag + '_' + act, kind: 'binding', host: 'ctl.power', subsystem: 'power', terminals: ['term.power.prog'], rev: 1, text: bindSrc('cb_' + tag + '_' + act, cb + '.' + act + '_button', 'PRESSED', proc, ['breaker = ' + cb], 'BUSY') });
  }
  const CB_OWN_BINDING = new Set(['power.cb.s4.hull', 'power.cb.s6.hull', 'power.cb.s4.main', 'power.cb.s4.tie', 'power.cb.s3.tie']);
  // Note: Q16 local CLOSE / OPEN pushbuttons on every breaker front: one list of ON lines per switchboard (s1…s6, garden, spokes), built from the buttons 95 registers at install time.
  // Note: set at the first actuate tick, when late loads (lifts, services) have attached their breakers; control bindings install from then on.
  let lateReady = false;
  function controlPrograms() {
    if (!lateReady) return [];
    const boards = new Map();
    for (const e of ops.equip.list((x) => (x.interfaces || []).some((i) => i.code === 'PWR_CB'))) {
      if (CB_OWN_BINDING.has(e.id) || !ops.controls || !ops.controls.get(e.id + '.close_button') || !ops.controls.get(e.id + '.open_button')) continue;
      const b = e.id.split('.')[2];
      if (!boards.has(b)) boards.set(b, []);
      boards.get(b).push(e.id);
    }
    const out = [];
    for (const [b, cbs] of boards) {
      const lines = ['-- Switchboard ' + b.toUpperCase() + ': local CLOSE / OPEN pushbuttons on each breaker front'];
      for (const cb of cbs) for (const [act, proc] of [['close', 'breaker_close'], ['open', 'breaker_open']]) lines.push('ON ' + cb + '.' + act + '_button PRESSED RUN ' + proc, '  breaker = ' + cb, '  REPEAT BUSY');
      out.push({ id: 'plant.bind.switchboard_' + b, name: 'switchboard_' + b, kind: 'binding', host: 'ctl.power', subsystem: 'power', terminals: ['term.power.prog'], rev: 1, label: 'Switchboard ' + b.toUpperCase() + ' breaker pushbuttons', text: PL(lines) });
    }
    // Note: Q15 service selectors of the garden water pumps and mode selectors of the lighting circuits that 95 registers.
    const has = (id) => !!(ops.controls && ops.controls.get(id));
    const pumps = ['water.spring_pump_', 'water.river_booster_', 'water.fountain_'].flatMap((p) => [0, 1, 2, 3, 4, 5].map((i) => p + i)).filter((id) => REG.has(id) && has(id + '.service_switch') && !ops.events.subscribers(id + '.service_switch', 'SELECTED').some((s) => s.kind !== 'native' && s.program !== 'plant.bind.garden_pump_services'));
    if (pumps.length) out.push({ id: 'plant.bind.garden_pump_services', name: 'garden_pump_services', kind: 'binding', host: 'ctl.water', subsystem: 'water', terminals: ['term.water.prog', 'term.garden.prog'], rev: 1, label: 'Garden water pump service selectors', text: PL(['-- Garden water pumps: OFF / AUTO / HAND service selectors'].concat(pumps.flatMap((id) => ['ON ' + id + '.service_switch SELECTED RUN water_pump_service', '  pump = ' + id, '  choice = event.value', '  REPEAT QUEUE']))) });
    // Note: other hull circuits with an alternate cable route (S6 hull: S6 normal, S5 alternate).
    if (has('power.circuit.s6.hull.source_selector')) out.push({ id: 'plant.bind.s6_hull_source', name: 's6_hull_source', kind: 'binding', host: 'ctl.power', subsystem: 'power', terminals: ['term.power.prog'], rev: 1, text: bindSrc('s6_hull_source', 'power.circuit.s6.hull.source_selector', 'SELECTED', 'circuit_source_select', ['normal = power.bus.s6', 'alternate = power.bus.s5', 'circuit = power.circuit.s6.hull', 'alt_label = "S5"', 'choice = event.value'], 'QUEUE') });
    for (const k of Object.keys(NH3_LINES)) if (k !== 'a' && has('thermal.nh3_line_' + k + '.isolate_button')) out.push({ id: 'plant.bind.nh3_' + k + '_isolate', name: 'nh3_' + k + '_isolate', kind: 'binding', host: 'ctl.thermal', subsystem: 'thermal', terminals: ['term.thermal.prog'], rev: 1, text: bindSrc('nh3_' + k + '_isolate', 'thermal.nh3_line_' + k + '.isolate_button', 'PRESSED', 'isolate_nh3_line', ['line = thermal.nh3_line_' + k], 'BUSY') });
    const circuits = Object.keys(LIGHTS).filter((id) => has(id + '.mode_selector'));
    if (circuits.length) out.push({ id: 'plant.bind.lighting_circuits', name: 'lighting_circuits', kind: 'binding', host: 'ctl.lighting', subsystem: 'lighting', terminals: ['term.power.prog', 'term.garden.prog'], rev: 1, label: 'Lighting circuit mode selectors', text: PL(['-- Lighting circuits: OFF / AUTO / ON mode selectors (AUTO = design schedule)'].concat(circuits.flatMap((id) => ['ON ' + id + '.mode_selector SELECTED RUN lighting_circuit_select', '  lights = ' + id, '  choice = event.value', '  automatic = "' + LIGHTS[id].sched + '"', '  REPEAT QUEUE']))) });
    return out;
  }
  PLANT_PROGRAMS.push({ id: 'plant.circuit_source_select', name: 'circuit_source_select', kind: 'procedure', host: 'ctl.power', subsystem: 'power', terminals: ['term.power.prog'], rev: 1, label: 'Circuit source selector', text: PL([
    'PROCEDURE circuit_source_select',
    '',
    'SETTINGS',
    '  normal    : PWR_BUS  = power.bus.s4',
    '  alternate : PWR_BUS  = power.bus.s3',
    '  circuit   : CIRCUIT  = power.circuit.s4.hull',
    '  alt_label : TEXT     = "S3"',
    '  choice    : TEXT     = "S4"',
    '  limit     : DURATION = 30 s',
    '',
    'STEPS',
    '  010  IF choice = alt_label',
    '  020    normal.assign_circuit',
    '           circuit = circuit',
    '           source = alternate',
    '           RESULT transfer',
    '  030    WAIT  transfer.done',
    '           TIMEOUT limit',
    '       ELSE',
    '  040    normal.assign_circuit',
    '           circuit = circuit',
    '           source = normal',
    '           RESULT transfer',
    '  050    WAIT  transfer.done',
    '           TIMEOUT limit',
    '       ENDIF',
    'END',
  ]) });
  PLANT_PROGRAMS.push({ id: 'plant.bind.s4_hull_source', name: 's4_hull_source', kind: 'binding', host: 'ctl.power', subsystem: 'power', terminals: ['term.power.prog'], rev: 1, text: bindSrc('s4_hull_source', 'power.circuit.s4.hull.source_selector', 'SELECTED', 'circuit_source_select', ['choice = event.value'], 'QUEUE') });
  // Note: OFF latches the drive stopped, AUTO follows the controlling program (remote reference), HAND runs at the drive's hand speed.
  const pumpServiceSrc = (name, def) => PL([
    'PROCEDURE ' + name,
    '',
    'SETTINGS',
    '  pump   : PUMP_CTL = ' + def,
    '  choice : TEXT     = "AUTO"',
    '  limit  : DURATION = 60 s',
    '',
    'STEPS',
    '  010  IF choice = "OFF"',
    '  020    pump.stop',
    '           RESULT latch',
    '  030    WAIT  latch.done',
    '           TIMEOUT limit',
    '       ELSE',
    '  040    IF choice = "HAND"',
    '  050      SET  pump.reference',
    '             VALUE local',
    '         ELSE',
    '  060      SET  pump.reference',
    '             VALUE remote',
    '         ENDIF',
    '  070    pump.start',
    '           RESULT release',
    '  080    WAIT  release.done',
    '           TIMEOUT limit',
    '       ENDIF',
    'END',
  ]);
  PLANT_PROGRAMS.push({ id: 'plant.pump_service_select', name: 'pump_service_select', kind: 'procedure', host: 'ctl.thermal', subsystem: 'thermal', terminals: ['term.thermal.prog'], rev: 1, label: 'Loop pump service selector (OFF / AUTO / HAND)', text: pumpServiceSrc('pump_service_select', 'thermal.pump_b') });
  for (const k of LOOP_KEYS) PLANT_PROGRAMS.push({ id: 'plant.bind.pump_' + k + '_service', name: 'pump_' + k + '_service', kind: 'binding', host: 'ctl.thermal', subsystem: 'thermal', terminals: ['term.thermal.prog'], rev: 1, text: bindSrc('pump_' + k + '_service', 'thermal.pump_' + k + '.service_switch', 'SELECTED', 'pump_service_select', ['pump = thermal.pump_' + k, 'choice = event.value'], 'QUEUE') });
  // Note: Q15/Q18 water pumps (irrigation, spring lifts, river boosters, fountains): one OFF / AUTO / HAND procedure on ctl.water, bound per registered service switch.
  PLANT_PROGRAMS.push({ id: 'plant.water_pump_service', name: 'water_pump_service', kind: 'procedure', host: 'ctl.water', subsystem: 'water', terminals: ['term.water.prog', 'term.garden.prog'], rev: 1, label: 'Garden water pump service selector (OFF / AUTO / HAND)', text: pumpServiceSrc('water_pump_service', 'water.spring_pump_0') });
  PLANT_PROGRAMS.push({ id: 'plant.bind.irrigation_pump_service', name: 'irrigation_pump_service_switch', kind: 'binding', host: 'ctl.water', subsystem: 'water', terminals: ['term.water.prog'], rev: 1, text: bindSrc('irrigation_pump_service_switch', 'water.pump_irrigation.service_switch', 'SELECTED', 'water_pump_service', ['pump = water.pump_irrigation', 'choice = event.value'], 'QUEUE') });
  // Note: Q15 lighting circuit mode selectors: OFF = schedule off, ON = always, AUTO = the circuit's design schedule (binding operand).
  PLANT_PROGRAMS.push({ id: 'plant.lighting_circuit_select', name: 'lighting_circuit_select', kind: 'procedure', host: 'ctl.lighting', subsystem: 'lighting', terminals: ['term.power.prog', 'term.garden.prog'], rev: 1, label: 'Lighting circuit mode selector (OFF / AUTO / ON)', text: PL([
    'PROCEDURE lighting_circuit_select',
    '',
    'SETTINGS',
    '  lights    : LGT_CTL = lighting.ring_s1',
    '  choice    : TEXT    = "AUTO"',
    '  automatic : TEXT    = "ship_day"',
    '',
    'STEPS',
    '  010  IF choice = "OFF"',
    '  020    SET  lights.schedule',
    '           VALUE off',
    '       ENDIF',
    '  030  IF choice = "ON"',
    '  040    SET  lights.schedule',
    '           VALUE always',
    '       ENDIF',
    '  050  IF choice = "AUTO"',
    '  060    SET  lights.schedule',
    '           VALUE automatic',
    '       ENDIF',
    'END',
  ]) });
  // Note: crop bay light switch: MAN (ON) keeps the grow lights on, AUTO (OFF) returns them to the 16 h photoperiod, through the generic lighting_circuit_select.
  for (const [nm, ev, ops2] of [['crop_lights_manual', 'ON', ['choice = "ON"']], ['crop_lights_auto', 'OFF', ['choice = "AUTO"', 'automatic = "crop_16h"']]]) PLANT_PROGRAMS.push({ id: 'plant.bind.' + nm, name: nm + '_switch', kind: 'binding', host: 'ctl.lighting', subsystem: 'lighting', terminals: ['term.garden.prog', 'term.power.prog'], rev: 1, text: bindSrc(nm + '_switch', 'lighting.crop_bays.manual_switch', ev, 'lighting_circuit_select', ['lights = lighting.crop_bays'].concat(ops2), 'QUEUE') });
  // Note: guarded ISOLATE buttons of the ammonia lines: close a line's isolation valves through THM_NH3 isolate (line = operand).
  PLANT_PROGRAMS.push({ id: 'plant.isolate_nh3_line', name: 'isolate_nh3_line', kind: 'procedure', host: 'ctl.thermal', subsystem: 'thermal', terminals: ['term.thermal.prog'], rev: 1, label: 'Isolate an ammonia line (ISOLATE buttons)', text: opProc('isolate_nh3_line', 'line', 'THM_NH3', 'thermal.nh3_line_a', 'isolate', '60 s', 'valves') });
  PLANT_PROGRAMS.push({ id: 'plant.bind.nh3_a_isolate', name: 'nh3_a_isolate', kind: 'binding', host: 'ctl.thermal', subsystem: 'thermal', terminals: ['term.thermal.prog'], rev: 1, text: bindSrc('nh3_a_isolate', 'thermal.nh3_line_a.isolate_button', 'PRESSED', 'isolate_nh3_line', ['line = thermal.nh3_line_a'], 'BUSY') });
  for (const k of LOOP_KEYS) PLANT_PROGRAMS.push({ id: 'plant.thm_loop_' + k, name: 'thm_loop_' + k, host: 'thermal.controller_' + k, subsystem: 'thermal', terminals: ['term.thermal.prog'], rev: 1, text: thmLoopSource(k), label: 'Loop ' + k.toUpperCase() + ' regulation and software trip' });

  // ================================================================ ticks
  // Note: compartment monitors report out-of-band air on terminals (diagnostic log only; hysteresis per compartment).
  function airAlarms() {
    for (const c of COMPS) {
      if (/^atm\.lock\./.test(c.id)) continue;
      const d = REG.get(c.id);
      if (!d.load.powered()) continue;
      const s = comp(c.id), P = cP(s), o2 = pp(s, 1), co2 = pp(s, 2);
      const pLo = c.env === 'garden' ? 74 : 82;
      if (P < pLo) raiseOnce('plow:' + c.id, 'E-ATM-0301', c.id, P.toFixed(1) + ' kPa'); else if (P > pLo + 1) clearLatch('plow:' + c.id);
      if (o2 < 18) raiseOnce('o2low:' + c.id, 'E-ATM-0302', c.id, 'ppO2 ' + o2.toFixed(1) + ' kPa'); else if (o2 > 18.5) clearLatch('o2low:' + c.id);
      if (co2 > 0.5) raiseOnce('co2hi:' + c.id, 'E-ATM-0303', c.id, 'ppCO2 ' + co2.toFixed(2) + ' kPa'); else if (co2 < 0.4) clearLatch('co2hi:' + c.id);
    }
  }
  function slowTick(dt) {
    airAlarms();
    // Note: UPS of host controllers: 2 h hold-up, recharges in 4 h.
    for (const id of Object.keys(HOSTS)) { const h = S.hosts[id], d = REG.get(id); if (d.load.powered()) h.ups = Math.min(1, h.ups + dt / 14400); else h.ups = Math.max(0, h.ups - dt / 7200); }
    waterTick(dt);
    habTick(dt);
    bioTick(dt);
    radTick(dt);
  }
  function hook() {
    ops.onTick('control', (dt) => { boundaryControl(dt); }, 40, 'plant-control');
    ops.onTick('actuate', (dt) => {
      if (!lateReady) { lateReady = true; installPrograms(); hardwireBreakers(); }
      for (const j of Object.values(S.jobs)) { const f = JOBS[j.kind]; if (f) { try { f(j, dt); } catch (e) { H.error('plant job ' + j.kind, e); delete S.jobs[j.op]; } } }
      boundaryTick(dt); pumpTick(dt); valveTick(dt); fanTick(dt); lockTick(dt); xferTick(dt);
      S.acc.op = (S.acc.op || 0) + dt;
      if (ops.clock.tick % 4 === 1) { opticsTick(S.acc.op); S.acc.op = 0; }
      if (ops.clock.tick % 4 === 3) lightingTick();
    }, 40, 'plant-actuate');
    // Note: C12-PLANT-E: META-02 responsibilities of the plant actuator, process and garden-water handlers (decisions live in the plant.* programs).
    if (ops.native && typeof ops.native.declare === 'function') {
      ops.native.declare('actuate:plant-actuate', 'physics', 'Moves actuators towards their requests: device operation mechanics (breaker spring, transfer switch, fill pump), pump and fan drive ramps, valve strokes, dimmer output, optics slew and boundary drives; no decisions.', 'plant');
      ops.native.declare('actuate:plant-garden-water', 'physics', 'Integrates the garden water cycle hydraulics (weirs, lift pump curves, river momentum, evaporation) from the actual pump speeds.', 'plant');
      // Note: C12-PLANT-A: responsibilities of the boundary transmitter, hazard and environment handlers.
      ops.native.declare('control:plant-control', 'sensor', 'Compartment monitor pressure-rate transmitters (5 s window) read by leak_response and the C&W loop, and the boundary ΔP switches (DP_OK edge); boundary decisions are plant.boundary_control, plant.boundary_part and plant.leak_response.', 'plant');
      ops.native.declare('process:plant-hazards', 'physics', 'Integrates fire growth, smoke layers, water-mist hydraulics, oxygen and ammonia leaks, batteries, contaminant removal, ignition and fault arrivals, equipment fire damage, and samples the detector heads; alarms, zone response and mist supervision are plant.fire_detection.', 'plant');
      ops.native.declare('environment:plant-environment', 'physics', 'Player physiology and exposure (gas, heat, dose), numeric state guard and ship-loss detection; no station operating policy.', 'plant');
      ops.native.declare('process:plant-process', 'physics', 'Integrates power flows (generation, storage, contactor state, breaker trip units, bus collapse), loop heat balance and radiators, gas and cabin temperatures, water, biosphere and dose at 1 s / 5 s.', 'plant');
    }
    // Note: FIX-F5: garden water cycle integrates at 1 s; lift-pump power is set every tick after pumpTick.
    ops.onTick('actuate', (dt) => { const A = S.acc; A.gw = fin(A.gw, 0) + dt; if (ops.clock.tick % 4 === 3) { gardenCycleTick(A.gw); A.gw = 0; } liftDemand(); }, 41, 'plant-garden-water');
    ops.onTick('process', (dt) => {
      // Note: power balance, thermal, ECLSS and gas flows integrate at 1 s, staggered over the four ticks of each second (no frame spikes).
      const A = S.acc;
      A.pw = (A.pw || 0) + dt; A.th += dt; A.ec += dt; A.at += dt; A.tp += dt;
      const ph = ops.clock.tick % 4;
      if (ph === 0) { powerTick(A.pw); A.pw = 0; }
      else if (ph === 1) { thermalTick(A.th); A.th = 0; }
      else if (ph === 2) { eclssTick(A.ec); A.ec = 0; }
      else { atmoTick(A.at); A.at = 0; tempTick(A.tp); A.tp = 0; }
      S.acc.slow += dt;
      if (S.acc.slow >= 5) { const d = S.acc.slow; S.acc.slow = 0; slowTick(d); }
    }, 40, 'plant-process');
    // Note: HAZ-SIM: oxygen leaks, fire, water mist, ammonia lines and batteries at 1 s; detection, contaminant removal and ignition checks at 5 s; equipment fire damage at 10 s.
    ops.onTick('process', (dt) => {
      const A = S.acc;
      A.hz = fin(A.hz, 0) + dt; A.hz5 = fin(A.hz5, 0) + dt; A.hz10 = fin(A.hz10, 0) + dt;
      if (ops.clock.tick % 4 === 2) { const d = A.hz; A.hz = 0; o2LeakTick(d); fireTick(d); mistTick(d); layerTick(d); nh3Tick(d); batteryTick(d); }
      if (A.hz5 >= 5) { const d = A.hz5; A.hz5 = 0; toxTick(d); detectTick(d); overheatIgnition(d); randomFaults(); }
      if (A.hz10 >= 10) { const d = A.hz10; A.hz10 = 0; if (S.fire.list.length || ZLIST.some((z) => { const c = comp(z.cid); return Math.max(c.T, c.lay ? c.lay.Tu : 0) - K0 > 70; })) consequences(d); }
    }, 42, 'plant-hazards');
    ops.onTick('environment', (dt) => {
      // Note: HOTFIX: the guard runs first so no poisoned value reaches the player, the rule, the sense phase or a save.
      atmoGuard();
      playerTick(dt);
      if (!finiteN(S.acc.loss)) S.acc.loss = 0;
      S.acc.loss += dt;
      if (S.acc.loss >= 10) { const d = S.acc.loss; S.acc.loss = 0; shipLossTick(d); }
    }, 40, 'plant-environment');
  }

  // ================================================================ public APIs (contract §9)
  const power = {
    attach(id, o) { if (!S) { H.error('power.attach before plant init: ' + id); return { powered: () => true, setDemand() {} }; } return attachLoad(id, o || {}); },
    summary() {
      if (!S) return { mode: 'SUN', pvMW: 12, loadMW: 7.4, batteryMW: 0, fuelCellMW: 0, socPct: 90, pumpRpm: 3400, hum: 1 };
      const P = S.power;
      return { mode: P.mode, pvMW: P.pvKW / 1000, loadMW: P.loadKW / 1000, batteryMW: P.batKW / 1000, fuelCellMW: P.fcKW / 1000, socPct: socFrac() * 100, pumpRpm: 3600 * S.pumps['thermal.pump_a'].actual, hum: P.loadKW / 7400 };
    },
    fault: (id, info) => (S ? powerFault(id, info) : { effect: 'plant not ready' }),
    bus: (b) => { const k = busKey(b); return S && S.power.bus[k] ? { energised: S.power.bus[k].on, loadKW: S.power.bus[k].kW } : null; },
    breaker: (id) => (S && S.breakers[id] ? Object.assign({}, S.breakers[id]) : null),
    circuit: (id) => (S && S.circuits[id] ? Object.assign({ live: circuitLive(id), feeder: feederOf(id) }, S.circuits[id]) : null),
    load: (id) => (S && S.loads[id] ? Object.assign({}, S.loads[id]) : null),
    // Note: G8/H3 read-only supply topology: load id → circuit, conductor id → circuit, and the circuit a load, conductor, breaker or circuit id belongs to.
    loadCircuits: () => (S ? Object.fromEntries(Object.entries(S.loads).map(([id, l]) => [id, l.circuit])) : {}),
    cables: () => Object.assign({}, CABLE_CIRCUIT),
    circuitOf: (id) => (!S ? null : S.circuits[id] ? id : CABLE_CIRCUIT[id] || (/^power\.cb\./.test(id) ? circuitOfBreaker(id) : S.loads[id] ? S.loads[id].circuit : null)),
    BUSES: BUSES.map(busId),
  };
  const thermal = {
    attach(id, o) { if (!S) { H.error('thermal.attach before plant init: ' + id); return { tempC: () => 20, setHeat() {}, tripped: () => false }; } return thermalAttach(id, o); },
    loop: (l) => { const k = loopKey(l); return S && k ? Object.assign({}, S.thermal[k]) : null; },
    // Note: DMG-SIM pipe rupture: coolant leaves the loop (glycol-water side); returns kg removed. Ammonia lines take damage through their own impl.damage (double walls).
    drain(l, kg, src) {
      const k = loopKey(l), m = fin(+kg, 0);
      if (!S || !k || !S.thermal[k] || !(m > 0)) return 0;
      const L = S.thermal[k], q = Math.min(m, L.coolant);
      L.coolant -= q; L.leakedKg = fin(L.leakedKg, 0) + q;
      return q;
    },
  };
  // Note: water plant inventory access for other owners (DMG-SIM ruptures); ledger entry 'leaked'.
  const water = {
    tank: (id) => (S && S.water.tanks[id] ? { id, L: S.water.tanks[id].L, cap: TANKS[id].cap } : null),
    drain(id, kg, src) {
      const t = S && S.water.tanks[id], m = fin(+kg, 0);
      if (!t || !(m > 0)) return 0;
      const q = Math.min(m, t.L);
      t.L -= q; S.water.ledger.leaked = fin(S.water.ledger.leaked, 0) + q;
      return q;
    },
    // Note: VAL-FLUIDS: spilled water collected by floor drains (tank id, e.g. water.grey) or soaked into the garden soil ('soil'); returns kg accepted, ledger 'recovered'.
    returnTo(id, kg, src) {
      const m = fin(+kg, 0);
      if (!S || !(m > 0)) return 0;
      let q = 0;
      if (id === 'soil') { q = m; S.water.soil += q; }
      else { const t = S.water.tanks[id]; if (!t || !TANKS[id]) return 0; q = Math.min(m, Math.max(0, TANKS[id].cap - t.L)); t.L += q; }
      S.water.ledger.recovered = fin(S.water.ledger.recovered, 0) + q;
      return q;
    },
  };
  const AREA_COMP = (w) => {
    if (typeof w !== 'string') return null;
    if (CIDX[w] !== undefined) return w;
    if (ZDEF[w]) return ZLIST.find((z) => z.key === w).cid;
    const rm = /^room\.(.+)$/.exec(w); if (rm && ZDEF[rm[1]]) return ZLIST.find((z) => z.key === rm[1]).cid;
    const m = /^ring\.s([1-6])$/.exec(w); if (m) return 'atm.ring.s' + m[1];
    const sp = /^spoke\.([a-f])$/.exec(w); if (sp) return 'atm.spoke_' + sp[1];
    if (w === 'core' || w === 'home-core' || w === 'home_core') return 'atm.home_core';
    if (w === 'garden') return 'atm.garden';
    return null;
  };
  // Note: zone strings from H.status: 'ring' / 'spoke' resolve to the player's own compartment when they are in that zone.
  function zoneComp(w) {
    const pc = playerComp(), z = COMPS[CIDX[pc]];
    if (w === 'ring') return z && z.env === 'ring' && !/^atm\.spoke_/.test(pc) ? pc : 'atm.lobby_a';
    if (w === 'spoke') return /^atm\.spoke_/.test(pc) ? pc : 'atm.spoke_a';
    return null;
  }
  const atmo = {
    compartmentAt: (p) => compartmentAt(p),
    reading(where) {
      if (!S) return null;
      if (where === 'exterior') { const m = S.radmon['rad.mon.hull']; return { compartment: 'ext', pressureKPa: 0, o2Pct: 0, co2kPa: 0, rhPct: 0, tempC: NaN, doseRate: m.rate, src: 'rad.mon.hull', t: ops.clock.t, quality: REG.get('rad.mon.hull').load.powered() ? 'good' : 'stale' }; }
      const cid = Array.isArray(where) ? compartmentAt(where) : AREA_COMP(where) || zoneComp(where) || compartmentAt(null);
      const d = REG.get(cid);
      const powered = d && d.load ? d.load.powered() : true;
      const key = 'reading:' + cid;
      if (powered) {
        const c = comp(cid), P = cP(c);
        const a = airOf(cid);
        const r = { compartment: cid, pressureKPa: P, o2Pct: (100 * pp(c, 1)) / P, co2kPa: pp(c, 2), rhPct: (100 * pp(c, 3)) / psat(c.T - K0), tempC: c.T - K0, doseRate: doseRate(cid), coPpm: a.coPpm, nh3Ppm: a.nh3Ppm, smoke: odOf(a.soot), src: cid, t: ops.clock.t, quality: 'good' };
        // Note: SMOKE-LAYER: values at head height (1.65 m above the floor) and the layer interface in a layered room; the mixed values elsewhere.
        const hv = c.lay && ZBY[cid] ? layerAir(cid, C.EYE_HEIGHT || 1.65) : null;
        r.headTempC = hv ? hv.T - K0 : r.tempC; r.headO2Pct = hv ? 100 * hv.X : r.o2Pct; r.headCo2kPa = hv ? hv.ppCO2 : r.co2kPa; r.headCoPpm = hv ? hv.coPpm : r.coPpm; r.headSmoke = hv ? odOf(hv.soot) : r.smoke;
        if (hv) { const lv = layerView(cid); r.layerZi = lv.zi; r.upperTempC = lv.upperTempC; r.upperSmoke = lv.upperOD; }
        S.samples[key] = r;
        return r;
      }
      const last = S.samples[key];
      return last ? Object.assign({}, last, { quality: 'stale' }) : { compartment: cid, src: cid, t: -Infinity, quality: 'none' };
    },
    boundary(id) {
      if (!S) return null;
      if (LOCK_OF_AGG[id]) return lockView(LOCK_OF_AGG[id]);
      if (/^bnd\.gate_[a-f][12]$/.test(id)) { const i = H.C.GATE_TAGS.indexOf(id.slice(9)); const r = gateView(i); return { requested: r.requested, position: r.position, sealed: r.sealed, blocked: r.blocked, powered: r.powered, operable: r.powered }; }
      const s = S.bnd[id];
      if (!s) return null;
      const pw = bndPowered(BNDS[BIDX[id]]);
      return { requested: s.req, position: s.pos, sealed: partSealed(id), blocked: !!(s.stall || s.jam || !pw), powered: pw, operable: ops.equip.alive(id), mode: s.mode, cycles: s.cycles || 0, autoClosed: !!s.autoClosed, interlockHeld: !!s.ilk, jammed: !!s.jam, supply: pw ? null : supplyOf(id) };
    },
    // Note: local presence sensor of an auto leaf: the leaf controller requests open at once (no wait for the control phase); src separates walkers from robots.
    presence(id, on, src) {
      if (!S || !S.bnd[id]) return;
      const s = S.bnd[id];
      const k = src || 'local';
      if (!s.pres || typeof s.pres !== 'object') s.pres = s.presence ? { local: 1 } : {};
      if (on) s.pres[k] = 1; else delete s.pres[k];
      const was = !!s.presence;
      s.presence = Object.keys(s.pres).length > 0;
      // Note: C12-PLANT-A: the sensor only reports; its PRESENCE edge reaches the installed boundary_part bindings (the leaf moves when that program requests it).
      if (was !== s.presence && ops.events && ops.events.fire) { try { ops.events.fire(id, 'PRESENCE', { present: s.presence }, { source: id, local: true }); } catch (e) { H.warn('plant: PRESENCE event ' + id + ' failed'); } }
    },
    exposure: (cid) => (S ? exposureOf(cid || playerComp()) : null),
    compartments: () => COMPS.map((c) => c.id),
    // Note: DMG-SIM breach area (m2) of one source on a compartment; 0 removes it; the total is the sum over sources (persisted).
    breach(cid, areaM2, src) {
      if (!S || CIDX[cid] === undefined) return false;
      const k = String(src || 'unknown'), a = Math.max(0, fin(+areaM2, 0)), B = S.atmo.bsrc;
      if (a > 0) B[k] = [cid, a]; else delete B[k];
      const sum = {};
      for (const [c, x] of Object.values(B)) sum[c] = (sum[c] || 0) + x;
      S.atmo.bsum = sum;
      return true;
    },
    breachArea: (cid) => (S ? fin(S.atmo.bsum[cid], 0) + fin((comp(cid) || {}).breach, 0) : 0),
    // Note: adds real gas (mol), soot (kg) or heat (J) to a compartment: boil-off, bank releases, pipe leaks.
    inject(cid, g) {
      if (!S || CIDX[cid] === undefined || !g) return false;
      const c = comp(cid), V = COMPS[CIDX[cid]].V;
      const add = (i, v) => { const x = fin(+v, 0); if (x) c.n[i] = Math.max(0, c.n[i] + x); };
      add(0, g.n2Mol); add(1, g.o2Mol); add(2, g.co2Mol); add(3, g.h2oMol);
      const ax = (i, v) => { const x = fin(+v, 0); if (x) c.x[i] = Math.max(0, c.x[i] + x); };
      ax(0, g.coMol); ax(1, g.sootKg); ax(2, g.nh3Mol);
      const hJ = fin(+g.heatJ, 0);
      if (hJ) c.T = Math.max(3, c.T + hJ / ((ZBY[cid] ? 3 : 1.5) * 1.2 * V * 1005));
      return true;
    },
    // Note: FIX-F2: airlock view by lock key (hull_4, hull_6, port_a, port_b) and the sequencer entry used by docking and passage requests.
    lock: (k) => (S && LOCKS[k] ? lockView(k) : null),
    lockCycle: (k, to, o) => (S ? lockCycle(k, to, o) : { ok: false, kind: 'unknown', why: 'no plant state' }),
    lockKeys: () => LOCK_KEYS.slice(),
    sealed: (id) => (S ? LOCK_OF_AGG[id] ? lockView(LOCK_OF_AGG[id]).sealed : (/^bnd\.gate_[a-f][12]$/.test(id) ? gateSealed(H.C.GATE_TAGS.indexOf(id.slice(9))) : partSealed(id)) : false),
  };
  function gateView(i) {
    const doors = [0, 1, 2].map((di) => { const id = `bnd.gate_${H.C.GATE_TAGS[i]}_door_${di}`, s = S.bnd[id]; return { id, requested: s.req, position: s.pos, mode: s.mode, powered: bndPowered(BNDS[BIDX[id]]) }; });
    const m = S.bnd[`bnd.gate_${H.C.GATE_TAGS[i]}_membrane`], du = S.bnd[`bnd.gate_${H.C.GATE_TAGS[i]}_duct`];
    const main = doors[1];
    return { id: 'bnd.gate_' + H.C.GATE_TAGS[i], requested: main.requested, position: main.position, sealed: gateSealed(i), doors, membrane: m.pos, duct: du.pos, mode: m.mode, openArea: gateArea(i), blocked: [...doors.map((d) => S.bnd[d.id]), m, du].some((x) => x.stall || x.jam), powered: doors.some((d) => d.powered) };
  }
  // Note: WORLD-B view. lighting(area) is the lamp output relative to the area's normal schedule (1 = normal, 0 = dark); lamp(area) is the absolute delivered fraction.
  const lightOfArea = (area) => { if (!S) return null; if (/^ring\.s[1-6]$/.test(area)) return S.lights['lighting.ring_' + area.slice(5)]; if (/^spoke\./.test(area)) return S.lights['lighting.spokes']; const id = LIGHT_OF_AREA[area]; return id ? S.lights[id] : null; };
  const areaBus = (area) => { if (/^ring\.s[1-6]$/.test(area)) return area.slice(5); if (area === 'core') return 's1'; if (area === 'garden') return 'garden'; if (/^spoke\./.test(area)) return 'spokes'; if (area === 'crop') return 's3'; return null; };
  const world = {
    lighting(area) { const l = lightOfArea(area); if (!l) return 1; if (l.normal < 0.02) return world.areaPowered(area) ? 1 : 0; return clamp(l.out / l.normal, 0, 1.5); },
    lamp(area) { const l = lightOfArea(area); return l ? l.out : 0; },
    misting(k) { if (!S) return 0; const v = S.water.valves['water.mast_' + String(((k % 12) + 12) % 12).padStart(2, '0')]; return v ? v.out : 0; },
    fountain(k) { if (!S) return 1; const p = S.pumps['water.fountain_' + (((+k || 0) % 6) + 6) % 6]; return p ? p.actual : 0; },
    get irrigation() { return S ? sat(S.water.irrFlow / 26) : 1; },
    // Note: FIX-F5 garden water cycle (m³/s, m/s): springFlow(k) basin outflow; streamFlow(k, j) outflow of reach j (0 plateau … 8 tread 0, 9 valley run = river inflow); fallFlow(k, i) terrace fall i (1…7) or the big fall (8).
    springFlow(k) { k = ((+k || 0) % 6 + 6) % 6; return S ? S.water.cyc.qs[k] : GW.streamQ; },
    streamFlow(k, j) { k = ((+k || 0) % 6 + 6) % 6; j = clamp(Math.round(+j || 0), 0, 9); return S ? S.water.cyc.q[k][j] : GW.streamQ; },
    fallFlow(k, i) { return world.streamFlow(k, 8 - clamp(Math.round(+i || 0), 1, 8)); },
    get riverSpeed() { return S ? S.water.cyc.v : GW.riverV; },
    waterDesign: { streamQ: GW.streamQ, liftQ: GW.streamQ, liftKW: GW.liftKW, boosterKW: GW.boosterKW, riverV: GW.riverV, rhoRiver: GW.rhoRiver, rhoSpring: GW.rhoSpring, rhoPlat: GW.rhoPlat, phi: GW.phi, eD: GW.eD, riverL: GW.L, riverA: GW.Ar, TH: GW.TH.slice(), PLAT: GW.PLAT, streams: GW.streams.map((s) => ({ th: s.th, sgn: s.sgn, len: s.len, reaches: s.R.map((n) => ({ name: n.name, A: n.A, b: n.b, rho: n.rho })) })) },
    gate(i) { return S ? gateView(((i % NG) + NG) % NG) : { requested: 1, position: 1, sealed: false }; },
    // Note: F-OPS-10: the release hold and battery change every tick, so they live in their own view (throttled to 2 Hz in worker mode) and not in the unthrottled collision view world.gate.
    gateRelease(i) { return S ? relView(((i % NG) + NG) % NG) : null; },
    areaPowered(area) { if (!S) return true; const b = areaBus(area); if (!b) return true; const cid = circuitId(b, 'lighting'); return circuitLive(cid); },
    get hum() { return S ? S.power.loadKW / 7400 : 1; },
    get pumpRpm() { return S ? 3600 * S.pumps['thermal.pump_a'].actual : 3400; },
    // Note: gate request from H.status / world controls: 'open' | 'closed' | 'auto' on every part (the software interlock still applies to opening).
    requestGate(i, what) {
      if (!S) return false;
      i = ((i % 12) + 12) % 12;
      const parts = [0, 1, 2].map((di) => `bnd.gate_${H.C.GATE_TAGS[i]}_door_${di}`).concat([`bnd.gate_${H.C.GATE_TAGS[i]}_membrane`, `bnd.gate_${H.C.GATE_TAGS[i]}_duct`]);
      if (what === 'auto') { for (const p of parts) bndReg(p, { mode: 'auto', autoClosed: false }); return true; }
      let ok = true;
      for (const p of parts) ok = commandBoundary(p, what === 'open', null) && ok;
      return ok;
    },
    machinery(id) { if (!S) return 1; const p = S.pumps[id]; return p ? p.actual : null; },
    // Note: HAZ-SIM: smoke visibility loss 0..1 over an 8 m sight line (extinction 8700 m2/kg soot), plume near field when a position is given.
    smoke(area) {
      if (!S) return 0;
      const cid = Array.isArray(area) ? compartmentAt(area) : AREA_COMP(area) || zoneComp(area);
      if (!cid || !comp(cid)) return 0;
      let soot = comp(cid).x[1] / COMPS[CIDX[cid]].V;
      if (Array.isArray(area) && comp(cid).lay && ZBY[cid]) soot = layerAir(cid, heightIn(cid, area)).soot;
      if (Array.isArray(area) && COMPS[CIDX[cid]].V > NEAR_V) soot += nearField(cid, area, 20).soot;
      return sat(1 - Math.exp(-8700 * soot * 8));
    },
    mist(area) { if (!S) return 0; const mz = typeof area === 'string' && /^fire\.mist\./.test(area) ? ZLIST.find((z) => 'fire.mist.' + z.key === area) : null; const cid = mz ? mz.cid : Array.isArray(area) ? compartmentAt(area) : AREA_COMP(area); return cid ? mistLevel(cid) : 0; },
    fireAt(area) {
      if (!S) return [];
      const cid = Array.isArray(area) ? compartmentAt(area) : AREA_COMP(area) || zoneComp(area);
      const out = [];
      for (const f of S.fire.list) if (f.stage !== 'out' && (!cid || f.compartment === cid)) out.push({ id: f.id, pos: f.pos ? f.pos.slice() : null, intensity: f.intensity, stage: f.stage, heatKW: f.heatKW, hrrKW: f.heatKW, compartment: f.compartment });
      return out;
    },
    // Note: smoke optical density (1/m, base 10) at a compartment or position.
    smokeOD(area) {
      if (!S) return 0;
      const cid = Array.isArray(area) ? compartmentAt(area) : AREA_COMP(area) || zoneComp(area);
      if (!cid || !comp(cid)) return 0;
      // Note: SMOKE-LAYER: at a position in a layered room, the layer at that height.
      if (Array.isArray(area) && comp(cid).lay && ZBY[cid]) return odOf(layerAir(cid, heightIn(cid, area)).soot);
      let soot = comp(cid).x[1] / COMPS[CIDX[cid]].V;
      if (Array.isArray(area) && COMPS[CIDX[cid]].V > NEAR_V) soot += nearField(cid, area, 20).soot;
      return odOf(soot);
    },
    // Note: SMOKE-LAYER: two-zone smoke layer of a compartment or position: {layered, zi (m above floor), ceilingH, upper/lower TempC, OD (1/m, base 10), CO, O2, floorRho}; unlayered rooms report zi = ceilingH and the mixed values.
    smokeLayer(area) {
      if (!S) return null;
      const cid = Array.isArray(area) ? compartmentAt(area) : AREA_COMP(area) || zoneComp(area);
      return cid && comp(cid) ? layerView(cid) : null;
    },
    // Note: VAL-DECOMP: condensation fog of a compartment or position (expansion-cooled air below its dew point).
    fog(area) {
      if (!S) return null;
      const cid = Array.isArray(area) ? compartmentAt(area) : AREA_COMP(area) || zoneComp(area);
      return cid && comp(cid) ? fogOf(cid) : null;
    },
  };
  const player = {
    get health() { return S ? S.player.health : 100; },
    get dose() { return S ? S.player.dose : 0; },
    get alive() { return S ? S.player.alive : true; },
    get cause() { return S ? S.player.cause : null; },
    // Note: FIX-F3: lifetime dose with its long-term excess cancer risk (ICRP 103, 5.5 %/Sv), the acute marrow dose (Gy-Eq) and the ARS phase.
    get radiation() { if (!S) return null; const pl = S.player, r = pl.ars, st = r && r.case ? arsState(pl) : { phase: 'none', cap: 100 }; return { lifetimeMSv: pl.dose, riskPct: 100 * (1 - Math.exp((-0.055 * pl.dose) / 1000)), acuteGyEq: r ? r.a : 0, peakGyEq: r ? r.peak : 0, arsRisk: r && r.case ? r.case.risk : 0, phase: st.phase, cap: st.cap, exposedAt: r && Number.isFinite(r.tc) ? r.tc : null }; },
    exposure() { if (!S) return null; const cid = playerComp(); return Object.assign(exposureOf(cid, headZ(cid)), S.player.hz || {}, { effects: S.player.effects.slice(), health: S.player.health, cohb: S.player.cohb, mask: Object.assign({}, S.player.mask) }); },
    // Note: test/debug facility: pin the player's exposure to a compartment (null = follow H.player.pos).
    place(cid) { if (S) S.player.place = cid && CIDX[cid] !== undefined ? cid : null; },
    // Note: test/debug facility: pin exposure fields ({pressureKPa, ppO2, ppCO2, tempC, doseRate, coPpm, nh3Ppm, smoke, radiantKW}); null clears.
    debugExposure(o) { if (S) S.player.debugExp = o && typeof o === 'object' ? Object.assign({}, o) : null; },
    get mask() { return S ? Object.assign({}, S.player.mask) : { worn: false, kind: null, remainingS: 0 }; },
    get carry() { return S ? Object.assign({}, S.player.carry) : {}; },
    get cohb() { return S ? S.player.cohb : 0.5; },
    wearMask: (kind) => (S ? wearMask(kind) : { ok: false, reason: 'plant not ready' }),
    removeMask() { if (!S) return { ok: false }; S.player.mask.worn = false; return { ok: true, remainingS: S.player.mask.remainingS }; },
    get extinguisher() { if (!S) return { held: false, remainingS: 0, units: 0 }; const pl = S.player, n = pl.carry.extinguisher || 0; return { held: n > 0, remainingS: n > 0 ? (pl.extAgent > 0 ? pl.extAgent : EXT_S) : 0, units: n }; },
    injure: (pts, cause, kind) => (S ? injure(pts, cause, kind) : { ok: false }),
  };
  // Note: HAZ-SIM public fire API (HAZ-FX renders and binds interactions from it).
  const fireApi = {
    list: () => (S ? S.fire.list.map((f) => ({ id: f.id, compartment: f.compartment, zone: f.zone, pos: f.pos ? f.pos.slice() : null, source: f.source, cause: f.cause, stage: f.stage, intensity: f.intensity, heatKW: f.heatKW, qmaxKW: f.qmaxKW, t0: f.t0, suppression: f.suppression, burnedKg: f.burnedKg, hrrpua: hrrpuaOf(f), fuelAreaM2: f.stage === 'out' ? 0 : Math.max(0, f.heatKW) / hrrpuaOf(f), sootKgS: fin(f.sootKgS, 0), convKW: 0.7 * Math.max(0, f.heatKW) })) : []),
    at(cid) { if (!S) return null; const c = Array.isArray(cid) ? compartmentAt(cid) : AREA_COMP(cid) || cid; const f = S.fire.list.find((x) => x.compartment === c && x.stage !== 'out'); return f ? fireApi.list().find((x) => x.id === f.id) : null; },
    extinguish: (id, method, ctx) => (S ? extinguish(id, method, ctx) : { ok: false, reason: 'plant not ready' }),
    risk: (cid, pos) => (S ? risk(AREA_COMP(cid) || cid, pos) : null),
    detections: () => (S ? Object.entries(S.fire.det).filter(([, d]) => d.alarm).map(([c, d]) => ({ detector: 'fire.det.' + zoneKey(c), compartment: c, kind: d.kind, t: d.t, level: d.level, confirmed: !!d.confirmed })) : []),
    trigger: (cid, src) => (S ? manualTrigger(AREA_COMP(cid) || cid, src) : { ok: false }),
    zones: () => ZLIST.map((z) => ({ key: z.key, compartment: z.cid, label: z.label, kind: z.kind, parent: z.parent, center: z.center, rect: z.rect ? Object.assign({}, z.rect) : null, volume: z.V, mist: z.mist, door: z.door, vent: z.vent, hullvent: z.hullvent })),
    faults: () => (S ? S.fire.faults.slice() : []),
    nh3: () => (S ? JSON.parse(JSON.stringify(S.nh3)) : {}),
    // Note: test/debug facility (not reachable from terminals): start a fire directly.
    ignite: (cid, o) => { if (!S) return null; const f = ignite(AREA_COMP(cid) || cid, o || {}); return f ? f.id : null; },
    // Note: test/debug facility: compartment id, zone key or a position; {source, heatKW, pos, stage}.
    debugIgnite(where, o) {
      if (!S) return null;
      o = o || {};
      const cid = Array.isArray(where) ? compartmentAt(where) : AREA_COMP(where) || where;
      const f = ignite(cid, { cause: 'debug ignition', source: o.source, q0: o.heatKW, pos: o.pos || (Array.isArray(where) ? where : null), stage: o.stage });
      return f ? f.id : null;
    },
    mistZones: () => ZLIST.filter((z) => z.mist).map((z) => {
      const nz = [];
      if (z.rect) {
        const r = z.rect, fl = z.kind === 'level' ? FR_M : C.R_FLOOR, len = r.s1 - r.s0, wid = r.y1 - r.y0;
        const ns = clamp(Math.round(len / 5), 1, 8), ny = clamp(Math.round(wid / 5), 1, Math.max(1, Math.floor(16 / ns)));
        for (let i = 0; i < ns; i++) for (let j = 0; j < ny; j++) nz.push(posAtS(r.s0 + (len * (i + 0.5)) / ns, r.y0 + (wid * (j + 0.5)) / ny, fl - z.h + 0.35));
      }
      return { id: 'fire.mist.' + z.key, compartment: z.cid, room: ZDEF[z.key].room || null, wing: ZDEF[z.key].kind === 'deck' ? z.key : null, label: z.label, nozzles: nz.length ? nz : null };
    }),
    detectors: () => (S ? COMPS.filter((c) => fireComp(c.id)).map((c) => { const d = S.fire.det[c.id] || {}, pw = panelAlive(); return { id: 'fire.det.' + zoneKey(c.id), compartment: c.id, kind: c.room ? 'smoke' : 'beam', state: !pw ? 'unpowered' : d.cond !== undefined && d.cond <= 0 ? 'fault' : d.alarm ? 'alarm' : 'normal', confirmed: !!d.confirmed, alarmKind: d.alarm ? d.kind : null, t: d.alarm ? d.t : null, powered: pw }; }) : []),
  };
  const stationsApi = {
    list: () => STATIONS.map((d) => { const st = S ? S.stations[d.id] : d.inv; return { id: d.id, kind: d.kind, label: d.label, pos: d.pos.slice(), compartment: d.compartment, masks: { pba: st.pba, ffr: st.ffr }, extinguishers: st.ext, spillKits: st.kits, patchKits: st.patch | 0, ...(Number.isFinite(d.yaw) ? { yaw: d.yaw } : {}) }; }),
    take: (id, item, ctx) => (S ? stationTake(id, item, ctx) : { ok: false, reason: 'plant not ready' }),
  };

  // ================================================================ module
  H.addModule({
    name: 'ops-plant',
    order: 91,
    headless: true,
    label: 'Starting the utility plant',
    init() {
      buildCompartments();
      buildBoundaries();
      buildStations();
      defineCatalogue();
      S = freshState();
      registerAll();
      hook();
      ops.power = power; ops.thermal = thermal; ops.atmo = atmo; ops.world = world; ops.player = player; ops.fire = fireApi; ops.stations = stationsApi; ops.water = water;
      ops.plant = { get S() { return S; }, REL, compartmentAt, doseRate, exposureOf, gateView, cP: (id) => cP(comp(id)), pp: (id, i) => pp(comp(id), i), damage: applyDamage, restartController: controllerRestart, COMPS, BNDS, LOOPS, sunFrac, survivable, gasTempAt: (cid, zh) => (S && comp(cid) ? gasTempAt(cid, zh) - K0 : null), layerAir: (cid, zh) => (S && comp(cid) ? layerAir(cid, zh) : null), layerView: (cid) => (S ? layerView(cid) : null), twoZoneCase, arsCase };
      ops.persist.register('plant', {
        save: () => JSON.parse(JSON.stringify(S, (k, v) => (k === '_links' ? undefined : v === Infinity ? 1e308 : v === -Infinity ? -1e308 : v))),
        load(d) {
          if (!d || d.v !== 1) throw new Error('plant save version ' + (d && d.v) + ' unsupported');
          const prev = S;
          S = mergeSaved(freshState(), d, prev);
          // Note: loads attached since the save keep their static wiring; restore their live record if missing.
          for (const [id, h] of LOADS) if (!S.loads[id]) S.loads[id] = { kW: 1, demand: 1, priority: 3, circuit: h.circuit, powered: true, shed: false, rideMs: 1000 };
        },
      });
      // Note: the six baseline records for loops A, C, D may be absent (CONTENT writes loop B); plant does not invent them.
    },
    lateInit() {
      // Note: network edges to the sector plant networks (SERVICES owns net.sector.* and the backbone); controller B only via its exterior service connection.
      const svcNet = !!(ops.services && typeof ops.services.addNetCtl === 'function');
      for (const [id, d] of REG) linkNet(id, d);
      NET_LINKED = true;
      // Note: host controllers answer NET_CTL (link_status, path, reconnect) over their sector uplink and the pre-cabled spoke/garden alternate.
      if (svcNet) {
        for (const [id, h] of Object.entries(HOSTS)) { try { ops.services.addNetCtl(id, { up: 'net.sector.' + (h.sector + 1), alt: h.alt, sector: h.sector }); } catch (e) { H.warn('plant: addNetCtl ' + id + ' failed'); } }
      }
      // Note: HAZ-SIM: detectors and mist systems hang on the fire panel loop (hardwired); the panel reports on sector 1 and the core switch.
      ops.net.edge({ a: PANEL, b: 'net.sector.1' });
      if (ops.entity.has('net.core')) ops.net.edge({ a: PANEL, b: 'net.core' });
      for (const e of ops.equip.list((x) => /^fire\.(det|mist)\./.test(x.id))) ops.net.edge({ a: e.id, b: PANEL, kind: 'data' });
      if (ops.entity.has('net.core')) ops.net.edge({ a: 'crew.mask', b: 'net.core', kind: 'data' });
      // Note: C12-PLANT-E: controller I/O cards, then the installed plant programs (only those the program store lacks).
      wireLoopIO();
      // Note: HACK: plant-only test worlds have no SERVICES backbone; a plain sector ring plus the garden uplinks lets the plant programs reach their equipment there.
      if (!ops.services) { for (let k = 1; k <= 6; k++) ops.net.edge({ a: 'net.sector.' + k, b: 'net.sector.' + ((k % 6) + 1), kind: 'data' }); ops.net.edge({ a: 'net.garden', b: 'net.sector.1', kind: 'data' }); ops.net.edge({ a: 'net.garden', b: 'net.sector.4', kind: 'data' }); }
      installPrograms();
      installProgramsA();
      if (H.events && typeof H.events.on === 'function') H.events.on('ops-restored', () => { installPrograms(); installProgramsA(); });
    },
  });
})();
} catch (e) { __halcyonFileError("83-ops-plant.js", e); } }
