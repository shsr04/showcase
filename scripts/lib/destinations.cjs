'use strict';
// Note: ONE destinations data file (spec F2): every required destination, its address, and every required route connection; route legs are generated from it, never typed per leg.
// Note: consumers: guided-destination-register-check.cjs (register vs runtime), guided-routes-check.cjs (LEGS), guided-route-evidence-check.cjs (records per connection), guided-no-gate-check.cjs.
// Note: evidence class of anything derived here: Source inspected (data); the legs are walked by scripts/lib/walkgrid.cjs and scripts/lib/lift-route.cjs (Simulation verified + geometric; Route walked only by a scripted browser walk, E-045).

// Note: DESTINATIONS rows: key (stable), reg (name on the Ring Deck directory, null = not listed), fn (route colour key), addr (directory address, F2 form), via (Entry via portal label, below-deck only), term (primary stand-point id), ids (every F2 id that must exist), sector (1-based, null = none), area/room (what the runtime terminal reports).
const DESTINATIONS = [
  { key: 'ops', reg: 'OPERATIONS CENTRE', fn: 'ops', addr: 'OPERATIONS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / OPERATIONS / OPS CONSOLE', term: 'term.ops.main', ids: ['term.ops.main'], sector: 1, area: 'Operations Centre', room: 'OPERATIONS' },
  { key: 'comms', reg: 'COMMS', fn: 'comms', addr: 'COMMS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / COMMS / COMMS PROGRAMMING', term: 'term.comms.prog', ids: ['term.comms.prog'], sector: 1, area: 'Operations Centre', room: 'COMMS' },
  { key: 'flight', reg: 'FLIGHT DIRECTOR', fn: 'ops', addr: 'OPERATIONS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / FLIGHT DIRECTOR / FLIGHT CONSOLE', term: 'term.flight.prog', ids: ['term.flight.prog'], sector: 1, area: 'Operations Centre', room: 'FLIGHT DIRECTOR' },
  { key: 'computers', reg: 'SECTOR COMPUTERS', fn: 'ops', addr: 'OPERATIONS · SECTOR 1 : RING DECK / OPERATIONS CENTRE / SECTOR COMPUTERS / RECORD COPY', term: 'term.computers.prog', ids: ['term.computers.prog'], sector: 1, area: 'Operations Centre', room: 'SECTOR COMPUTERS' },
  { key: 'thermal', reg: 'THERMAL', fn: 'thermal', addr: 'THERMAL · SECTOR 4 : RING DECK / MACHINE HALL 1 / CONTROL ROOM 1 / THERMAL PROGRAMS · MANUALS', term: 'term.thermal.prog', ids: ['term.thermal.prog', 'doc.thermal', 'station.thermal'], sector: 4, area: 'Machine Hall 1', room: 'CONTROL ROOM 1' },
  { key: 'switchgear', reg: 'POWER · SWITCHGEAR', fn: 'power', addr: 'POWER · SECTOR 4 : RING DECK / SWITCHGEAR & STORAGE / SWITCHGEAR / POWER PROGRAMS', term: 'term.power.prog', ids: ['term.power.prog', 'panel.power.cb.s4.hull', 'station.board.s4'], sector: 4, area: 'Switchgear & Storage', room: 'SWITCHGEAR' },
  { key: 'powercond', reg: 'POWER CONDITIONING', fn: 'power', addr: 'POWER · SECTOR 4 : RING DECK / POWER CONDITIONING / POWER CONTROL / POWER MANUALS', term: 'doc.power', ids: ['doc.power'], sector: 4, area: 'Power Conditioning', room: 'POWER CONTROL' },
  { key: 'fab', reg: 'FABRICATION · ROBOTICS', fn: 'fab', addr: 'FABRICATION · SECTOR 6 : RING DECK / FABRICATION HALL / FABRICATION HALL / ROBOTICS PROGRAMS · MANUALS', term: 'term.robotics.prog', ids: ['term.robotics.prog', 'doc.robotics', 'station.receiver_service', 'station.fab'], sector: 6, area: 'Fabrication Hall', room: 'FABRICATION HALL' },
  { key: 'vault', reg: 'SPARES VAULT', fn: 'stores', addr: 'STORES · SECTOR 6 : DECK −2 / SPARES VAULT / RECEIVING · RFID / STORES TERMINAL', via: 'SPARES VAULT · DECK −2 ↓', level: 'spares', term: 'term.stores.vault', ids: ['term.stores.vault'], sector: 6, area: 'Spares Vault', room: 'RECEIVING · RFID' },
  { key: 'storesoffice', reg: 'STORES OFFICE', fn: 'stores', addr: 'STORES · SECTOR 3 : RING DECK / AQUAPONICS & STORES / OFFICE / STORES TERMINAL', term: 'term.stores', ids: ['term.stores'], sector: 3, area: 'Aquaponics & Stores', room: 'OFFICE' },
  { key: 'hull', reg: 'HULL ACCESS', fn: 'fab', addr: 'FABRICATION BRANCH · SECTOR 6 : RING DECK / HULL ACCESS / LOCK CONTROL / DOCKING PROGRAMS', term: 'term.docking.prog', ids: ['term.docking.prog', 'doc.docking'], sector: 6, area: 'Hull Access', room: 'LOCK CONTROL' },
  // Note: robot airlock into the exterior conduit; a panel, never a human route to the link slots, so no route connection and no directory row.
  { key: 'hulldoor', reg: null, fn: null, addr: null, term: null, ids: ['panel.bnd.hull_door_4'], sector: 4, area: null, room: null, noRoute: true },
  { key: 'observatory', reg: 'OBSERVATORY', fn: 'science', addr: 'SCIENCE · SECTOR 2 : RING DECK / OBSERVATORY / CONTROL ROOM / SCIENCE PROGRAMS', term: 'term.science.prog', ids: ['term.science.prog', 'doc.science'], sector: 2, area: 'Observatory', room: 'CONTROL ROOM' },
  { key: 'labs', reg: 'SCIENCE OFFICES', fn: 'science', addr: 'SCIENCE · SECTOR 2 : RING DECK / SCIENCE WING / SCIENCE OFFICES / LAB RECORDS', term: 'info.labs', ids: ['info.labs'], sector: 2, area: 'Science Wing', room: 'SCIENCE OFFICES' },
  { key: 'growhall', reg: 'GROW HALL A', fn: 'garden', addr: 'GARDEN · SECTOR 3 : RING DECK / GROW HALL A / LED CONTROL · SEEDLINGS / GARDEN PROGRAMS', term: 'term.garden.prog', ids: ['term.garden.prog', 'doc.garden'], sector: 3, area: 'Grow Hall A', room: 'LED CONTROL · SEEDLINGS' },
  { key: 'water', reg: 'WATER RECOVERY', fn: 'water', addr: 'WATER · SECTOR 5 : RING DECK / WATER RECOVERY / PUMPS · FILTERS / WATER PROGRAMS', term: 'term.water.prog', ids: ['term.water.prog', 'doc.water'], sector: 5, area: 'Water Recovery', room: 'PUMPS · FILTERS' },
  { key: 'eclss', reg: 'LIFE SUPPORT', fn: 'water', addr: 'WATER BRANCH · SECTOR 5 : RING DECK / ECLSS-A / ATMOSPHERE CONTROL CENTRE / LIFE SUPPORT PROGRAMS', term: 'term.lifesupport.prog', ids: ['term.lifesupport.prog', 'doc.lifesupport'], sector: 5, area: 'ECLSS-A', room: 'ATMOSPHERE CONTROL CENTRE' },
  { key: 'medical', reg: 'MEDICAL CENTRE', fn: 'medical', addr: 'MEDICAL · HOME CORE LEVEL / MEDICAL CENTRE / COUNSELING / MEDICAL RECORDS', via: 'HOME CORE PORTAL · HOME CORE ↓', term: 'info.medical', ids: ['info.medical'], sector: 1, area: 'Medical Centre', room: 'COUNSELING' },
  { key: 'havenA', reg: 'HAVEN A', fn: 'ops', addr: 'HOME CORE LEVEL / HAVEN A / SHELTER COMMONS / SHELTER CONTROLS', via: 'HOME CORE · HAVEN A ↓', level: 'core', term: 'info.haven', ids: ['info.haven'], sector: 1, area: 'Haven A', room: 'SHELTER COMMONS' },
  { key: 'havenD', reg: 'HAVEN D · ALT OPS', fn: 'ops', addr: 'OPERATIONS BRANCH · SECTOR 4 : DECK −2 / HAVEN D / ALT OPS / ALT OPS CONSOLE', via: 'HAVEN D · ALT OPS ↓', level: 'havenD', term: 'term.ops.alt', ids: ['term.ops.alt'], sector: 4, area: 'Haven D', room: 'ALT OPS' },
  // Note: the Garden is a shared level reached by a spoke lift, not a room of Sector 3; its directory row has no sector and no terminal id.
  { key: 'garden', reg: 'GARDEN', fn: 'garden', addr: 'GARDEN · SPOKE LIFT → GARDEN STOP → KIOSK EXIT → PATHS AND GREAT FOUNTAIN', term: null, anchor: 'place:garden-A', ids: [], sector: null, area: null, room: null, shared: true },
];

// Note: stations and panels that are not terminals (checked against O.term or the station/panel list).
const NON_TERMINAL_PREFIX = /^(station|panel)\./;

// Note: external sources and targets: never a walkable destination, never in the register, never a connection end.
const EXTERNAL = ['G-2', 'relay A', 'Thalia', '7F'];

// Note: portal labels that must appear on the Ring Deck signage (rows with a level key: Deck -2 rooms and Haven A); the Medical row's portal is the Home Core hall entrance, not a deck sign.
const PORTAL_LABELS = () => DESTINATIONS.filter((d) => d.via && d.level).map((d) => d.via);

// Note: CONNECTIONS = the F2 "required route connections, in delivery order". Fields: id, name, from/to (destination keys or stop keys), mode (walk | lift-down | lift-up | spoke-lift), extra (opt-in, not in the default run), ack, stops/parts (explicit stop lists for the legs that are not terminal-to-terminal), lift (ringKey of the level lift), spoke (letter), order, spec (the F2 sentence it answers).
// Note: a connection with only from/to is generated as the lane walk [from, lane:from, walk:lane:to, to]; below-deck ends use the same planner (stairs) as the existing legs.
const CONNECTIONS = [
  { id: 'cabin-ops', order: 1, name: 'C-09 cabin -> Operations (A1)', stops: ['place:home-cabin', 'lane:portal-exit', 'walk:lane:term.ops.main', 'term.ops.main'], from: 'cabin', to: 'ops', spec: 'C-09 -> Home Core portal -> A1 -> Operations' },
  { id: 'cabin-ops-ack', order: 1, name: 'J02 C-09 cabin -> Operations after ACK', ack: true, stops: ['place:home-cabin', 'lane:portal-exit', 'walk:lane:term.ops.main', 'term.ops.main'], from: 'cabin', to: 'ops', spec: 'opening route after the caution is acknowledged (J02)' },
  { id: 'cabin-ops-wrongturn', order: 1, name: 'J03 C-09 cabin -> Operations after a wrong turn', parts: [['place:home-cabin', 'lane:portal-exit', 'walk:lane:term.robotics.prog', 'term.robotics.prog'], ['here', 'lane:term.robotics.prog', 'walk:lane:term.ops.main', 'term.ops.main']], from: 'cabin', to: 'ops', spec: 'opening route after a wrong turn to Fabrication and back (J03)' },
  { id: 'ops-thermal', order: 2, name: 'Ops -> Thermal (CONTROL ROOM 1)', from: 'ops', to: 'thermal', spec: 'Operations -> Machine Hall 1' },
  { id: 'thermal-switchgear', order: 2, name: 'Thermal -> Switchgear', from: 'thermal', to: 'switchgear', spec: 'nearby Switchgear' },
  { id: 'thermal-powercond', order: 2, extra: true, name: 'Thermal -> Power Conditioning', from: 'thermal', to: 'powercond', spec: 'Power Conditioning when needed' },
  { id: 'switchgear-powercond', order: 2, extra: true, name: 'Switchgear -> Power Conditioning', from: 'switchgear', to: 'powercond', spec: 'Power Conditioning when needed (from Switchgear)' },
  { id: 'switchgear-fab', order: 3, name: 'Switchgear -> Fabrication (Power side, gate F1)', from: 'switchgear', to: 'fab', spec: 'Power facilities -> Sector 6 Fabrication Hall' },
  { id: 'ops-fab', order: 3, name: 'Ops -> Fabrication (Sector 1 side, gate F2)', from: 'ops', to: 'fab', spec: 'Sector 1/Spoke A approach to Sector 6' },
  { id: 'fab-vault', order: 3, name: 'Fabrication -> Spares Vault', stops: ['term.robotics.prog', 'lane:term.robotics.prog', 'lane:term.stores.vault', 'term.stores.vault'], from: 'fab', to: 'vault', spec: 'Fabrication Hall -> Spares Vault' },
  { id: 'vault-fab', order: 3, name: 'Spares Vault -> Fabrication', stops: ['term.stores.vault', 'lane:term.stores.vault', 'lane:term.robotics.prog', 'term.robotics.prog'], from: 'vault', to: 'fab', spec: 'Spares Vault -> Fabrication Hall' },
  { id: 'fab-ops', order: 4, name: 'Fabrication -> Operations (return via F2)', stops: ['term.robotics.prog', 'lane:term.robotics.prog', 'walk:lane:term.comms.prog', 'term.comms.prog'], from: 'fab', to: 'comms', spec: 'back to Operations/Comms for reception' },
  { id: 'fab-switchgear', order: 4, name: 'Fabrication -> Switchgear (return via F1)', from: 'fab', to: 'switchgear', spec: 'return via the Power side' },
  { id: 'fab-hull', order: 4, extra: true, name: 'Fabrication -> Hull Access', from: 'fab', to: 'hull', spec: 'Fabrication -> Hull Access for the optional survey' },
  { id: 'hull-ops', order: 4, extra: true, name: 'Hull Access -> Operations/Comms', from: 'hull', to: 'comms', spec: 'Hull Access -> back to Operations/Comms' },
  { id: 'ops-labs', order: 5, extra: true, name: 'Ops -> Science offices', from: 'ops', to: 'labs', spec: 'Operations -> Science offices' },
  { id: 'labs-observatory', order: 5, extra: true, name: 'Science offices -> Observatory', from: 'labs', to: 'observatory', spec: 'Science offices -> Observatory' },
  { id: 'ops-garden', order: 5, extra: true, mode: 'spoke-lift', spoke: 'A', name: 'Ops -> Garden (Spoke A lift)', from: 'ops', to: 'garden', spec: 'Operations/Spoke A -> Garden' },
  { id: 'garden-ops', order: 5, extra: true, mode: 'spoke-lift', spoke: 'A', back: true, name: 'Garden -> Ops (Spoke A lift return)', from: 'garden', to: 'ops', spec: 'Garden and return' },
  { id: 'ops-water', order: 6, extra: true, name: 'Ops -> Water Recovery', from: 'ops', to: 'water', spec: 'Ring paths -> Water Recovery' },
  { id: 'ops-growhall', order: 6, extra: true, name: 'Ops -> Grow Hall A (Garden terminals)', from: 'ops', to: 'growhall', spec: 'Ring paths -> Grow Hall' },
  { id: 'ops-havenD', order: 7, extra: true, name: 'Ops -> Haven D (ALT OPS)', from: 'ops', to: 'havenD', spec: 'Operations -> Haven D archive branch' },
  { id: 'havenD-ops', order: 7, extra: true, name: 'Haven D -> Ops (return)', from: 'havenD', to: 'ops', spec: 'Haven D archive branch and return' },
  { id: 'ops-havenA', order: 7, extra: true, mode: 'lift-down', lift: 'core', name: 'Ops -> Haven A (Home Core lift, SHELTER COMMONS)', from: 'ops', to: 'havenA', spec: 'Operations -> Haven A with lift and gate waits' },
  { id: 'observatory-havenA', order: 7, extra: true, mode: 'lift-down', lift: 'core', name: 'Observatory -> Haven A (Home Core lift, SHELTER COMMONS)', from: 'observatory', to: 'havenA', spec: 'Observatory -> Haven A with lift and gate waits' },
  { id: 'havenA-ops', order: 7, extra: true, mode: 'lift-up', lift: 'core', name: 'Haven A -> Ops (Home Core lift return)', from: 'havenA', to: 'ops', spec: 'Haven A -> Operations return' },
];

const byKey = (k) => DESTINATIONS.find((d) => d.key === k) || null;
// Note: stand-point id of a destination key (cabin has a place id, everything else a terminal id).
const standId = (k) => (k === 'cabin' ? 'place:home-cabin' : (byKey(k) || {}).term || null);

// Note: the stop list of one connection: explicit stops/parts win; a lift or spoke connection returns the walking parts around the ride; the default is the lane walk.
function stopsOf(c) {
  if (c.stops || c.parts) return { stops: c.stops, parts: c.parts };
  const a = standId(c.from), b = standId(c.to);
  if (c.mode === 'lift-down') return { toPortal: [a, 'lane:' + a, 'walk:lane:' + b, 'here'], ride: { ringKey: c.lift, dir: 'down' }, after: b };
  if (c.mode === 'lift-up') return { before: a, ride: { ringKey: c.lift, dir: 'up' }, toDest: ['here', 'lane:' + b, 'walk:lane:' + b, b] };
  if (c.mode === 'spoke-lift') return { spoke: c.spoke, back: !!c.back, from: a, to: b };
  return { stops: [a, 'lane:' + a, 'walk:lane:' + b, b] };
}

// Note: the legs of the walk libraries, generated from CONNECTIONS (mode walk only; the lift and spoke modes are driven by guided-routes-check.cjs through scripts/lib/lift-route.cjs).
function legs() {
  return CONNECTIONS.filter((c) => !c.mode).map((c) => {
    const s = stopsOf(c), leg = { id: c.id, name: c.name };
    if (c.extra) leg.extra = true;
    if (c.ack) leg.ack = true;
    if (s.stops) leg.stops = s.stops;
    if (s.parts) leg.parts = s.parts;
    return leg;
  });
}

// Note: connection ids that must carry an evidence record (every connection, default and extra).
const evidenceIds = () => CONNECTIONS.map((c) => c.id);

// Note: route anchors per connection for scripts/guided-route-walk.cjs: ring (s, y) points from scripts/lib/destinations-waypoints.json (generated by scripts/guided-waypoints-gen.cjs); lift, spoke and ack connections have none, so the driver reports NO-WAYPOINTS for them.
function waypoints(c) {
  try {
    const f = require('node:path').join(__dirname, 'destinations-waypoints.json');
    const j = JSON.parse(require('node:fs').readFileSync(f, 'utf8'));
    const w = j.waypoints && j.waypoints[c && c.id];
    return Array.isArray(w) && w.length ? w : null;
  } catch (e) { return null; }
}

module.exports = { waypoints, DESTINATIONS, CONNECTIONS, EXTERNAL, NON_TERMINAL_PREFIX, PORTAL_LABELS, byKey, standId, stopsOf, legs, evidenceIds };
