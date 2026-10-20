'use strict';
/* ==== 95-ops-controls.js ==== */
window.__halcyonFile = "95-ops-controls.js";
{ try {
// Note: C12-CONTROLS: physical control stations for every manually initiated procedure (concept §12.3, OPS-CONTRACT-12 §4); contacts fire H.ops.events, bindings decide.
(() => {
  const OPS = H.ops;
  if (!OPS) { H.error('95-ops-controls: H.ops core missing'); return; }
  const safe = (fn, d) => { try { return fn(); } catch (e) { return d; } };

  // ------------------------------------------------------------ catalogue (headless-safe data, registered at load so bindings validate against it)
  // Note: control = {id, kind, legend 'LINE 1|LINE 2', label, host, sub, col (IEC 60073 head colour), values, initial, guard, lamp() → 0 off | 1 on | 2 flash}.
  const rd = (id, f) => { const e = OPS.equip.get(id); if (!e || !e.impl || !e.impl.read) return null; const s = safe(() => e.impl.read(f, {}), null); return s ? s.v : null; };
  const num = (v) => (v && typeof v === 'object' ? v.v : v);
  const cbLamp = (cb, closed) => () => { const s = rd(cb, 'state'); if (!s) return 0; if (closed) return s === 'closed' ? 1 : 0; return s === 'tripped' ? 2 : s === 'closed' ? 0 : 1; };
  const lockLamp = (agg) => () => { const b = safe(() => OPS.atmo && OPS.atmo.boundary && OPS.atmo.boundary(agg), null); return b && b.cycling ? 2 : 0; };
  const mistLamp = (m) => () => (rd(m, 'discharging') ? 1 : 0);
  const devLamp = (id, f, test) => () => (test(rd(id, f)) ? 1 : 0);
  const B = (id, legend, label, host, sub, col, o) => Object.assign({ id, kind: 'button', legend, label, host, sub, col: col || 'black' }, o || {});
  const SW = (id, legend, label, host, sub, initial, o) => Object.assign({ id, kind: 'switch', legend, label, host, sub, values: ['OFF', 'ON'], initial }, o || {});
  const KEY = (id, legend, label, host, sub, o) => Object.assign({ id, kind: 'key', legend, label, host, sub, values: ['OFF', 'ON'], initial: 'off' }, o || {});
  const SEL = (id, legend, label, host, sub, values, initial, o) => Object.assign({ id, kind: 'selector', legend, label, host, sub, values, initial }, o || {});
  const HOA = ['OFF', 'AUTO', 'HAND'];
  // Note: adopted = a control another owner registers (id, kind, values, host from its descriptor); 95 only gives it hardware, a place and an E contact.
  const ADOPT = (id, legend, col, o) => Object.assign({ id, adopt: true, kind: 'button', legend, label: id, host: null, sub: null, col: col || 'black' }, o || {});
  // Note: C&W acknowledge (C12-FLIGHT binds it): the annunciator has its own battery; the lamp flashes while an alarm is unacknowledged.
  const cwAlive = () => !!(H.ops.cw && H.ops.cw.status && safe(() => H.ops.cw.status().alive, false));
  const CWACK = (id) => B(id, 'C&W|ACKNOWLEDGE', 'Caution & warning · acknowledge', 'cw.system', 'computers', 'yellow', { powered: cwAlive, lamp: () => { const l = H.ops.cw && H.ops.cw.line ? safe(() => H.ops.cw.line(), null) : null; return !l ? 0 : l.flash ? 2 : 1; } });
  // Note: device classes come from the model (H.ops.equip at load), so every member of a covered class gets its control (user Q15/Q16).
  // Note: members of the covered device classes as the model registers them; equipment appears at init (after 95 loads), and tests/c12-controls-coverage.mjs fails when model and list drift.
  const KNOWN = {
    FIR_DET: ['fire.det.lobby_a', 'fire.det.lobby_b', 'fire.det.lobby_c', 'fire.det.lobby_d', 'fire.det.lobby_e', 'fire.det.lobby_f', 'fire.det.ring_s1', 'fire.det.ring_s2', 'fire.det.ring_s3', 'fire.det.ring_s4', 'fire.det.ring_s5', 'fire.det.ring_s6', 'fire.det.spoke_a', 'fire.det.spoke_b', 'fire.det.spoke_c', 'fire.det.spoke_d', 'fire.det.spoke_e', 'fire.det.spoke_f', 'fire.det.garden', 'fire.det.home_core', 'fire.det.spindle', 'fire.det.room_mh1', 'fire.det.room_mh2', 'fire.det.room_pwr', 'fire.det.room_switch', 'fire.det.room_eclss', 'fire.det.room_ops', 'fire.det.room_fab', 'fire.det.room_galley', 'fire.det.room_datahall_a', 'fire.det.room_datahall_d', 'fire.det.pipeway_a', 'fire.det.pipeway_c', 'fire.det.pipeway_d'],
    FIR_MIST: ['fire.mist.mh1', 'fire.mist.mh2', 'fire.mist.galley', 'fire.mist.datahall_a', 'fire.mist.datahall_d'],
    PUMP_CTL: ['thermal.pump_a', 'thermal.pump_b', 'thermal.pump_c', 'thermal.pump_d', 'bnd.hull_door_4_pump', 'bnd.hull_door_6_pump', 'bnd.port_a_pump', 'bnd.port_b_pump', 'water.pump_irrigation', 'water.pump_transfer', 'water.spring_pump_0', 'water.spring_pump_1', 'water.spring_pump_2', 'water.spring_pump_3', 'water.spring_pump_4', 'water.spring_pump_5', 'water.river_booster_0', 'water.river_booster_1', 'water.river_booster_2', 'water.fountain_0', 'water.fountain_1', 'water.fountain_2', 'water.fountain_3', 'water.fountain_4', 'water.fountain_5'],
    PWR_CB: ['power.cb.s1.main', 'power.cb.s1.tie', 'power.cb.s2.main', 'power.cb.s2.tie', 'power.cb.s3.main', 'power.cb.s3.tie', 'power.cb.s4.main', 'power.cb.s4.tie', 'power.cb.s5.main', 'power.cb.s5.tie', 'power.cb.s6.main', 'power.cb.s6.tie', 'power.cb.garden.main', 'power.cb.garden.tie', 'power.cb.spokes.main', 'power.cb.spokes.tie', 'power.cb.s1.aux', 'power.cb.s2.aux', 'power.cb.s3.aux', 'power.cb.s4.aux', 'power.cb.s5.aux', 'power.cb.s6.aux', 'power.cb.garden.aux', 'power.cb.spokes.aux', 'power.cb.s4.hull', 'power.cb.s6.hull', 'power.cb.s4.control', 'power.cb.s5.control', 'power.cb.s3.control', 'power.cb.s4.thermal', 'power.cb.s5.thermal', 'power.cb.s6.thermal', 'power.cb.s1.eclss', 'power.cb.s2.eclss', 'power.cb.s3.eclss', 'power.cb.s4.eclss', 'power.cb.s5.eclss', 'power.cb.s6.eclss', 'power.cb.garden.eclss', 'power.cb.s1.boundaries', 'power.cb.s2.boundaries', 'power.cb.s3.boundaries', 'power.cb.s4.boundaries', 'power.cb.s5.boundaries', 'power.cb.s6.boundaries', 'power.cb.garden.boundaries', 'power.cb.s5.water', 'power.cb.garden.water', 'power.cb.s3.water', 'power.cb.s1.lighting', 'power.cb.s2.lighting', 'power.cb.s3.lighting', 'power.cb.s4.lighting', 'power.cb.s5.lighting', 'power.cb.s6.lighting', 'power.cb.garden.lighting', 'power.cb.spokes.lighting', 'power.cb.s1.habitat', 'power.cb.garden.garden', 'power.cb.s3.garden', 'power.cb.s4.fire', 'power.cb.s1.fire', 'power.cb.s1.flight', 'power.cb.s2.science', 'power.cb.s4.propulsion', 'power.cb.s4.trim', 'power.cb.s1.controls', 'power.cb.s1.transport', 'power.cb.s2.transport', 'power.cb.s3.transport', 'power.cb.s4.transport', 'power.cb.s5.transport', 'power.cb.s6.transport', 'power.cb.garden.transport'],
    PWR_CABLE: ['power.cable.s4.hull', 'power.cable.s6.hull', 'power.cable.mh1.tray', 'power.cable.mh2.tray', 'power.cable.pwr.tray', 'power.cable.switch.tray', 'power.cable.eclss.tray', 'power.cable.ops.tray', 'power.cable.fab.tray', 'power.cable.galley.tray', 'power.cable.datahall_a.tray', 'power.cable.datahall_d.tray'],
    LGT_CTL: ['lighting.ring_s1', 'lighting.ring_s2', 'lighting.ring_s3', 'lighting.ring_s4', 'lighting.ring_s5', 'lighting.ring_s6', 'lighting.core', 'lighting.garden', 'lighting.spokes', 'lighting.crop_bays'],
    THM_LOOP: ['thermal.loop_a', 'thermal.loop_b', 'thermal.loop_c', 'thermal.loop_d'],
    THM_NH3: ['thermal.nh3_line_a', 'thermal.nh3_line_c', 'thermal.nh3_line_d'],
    ROB_SVC: ['robots.service_unit_a', 'robots.service_unit_b', 'robots.hull_crawler_c'],
    THM_RAD: ['thermal.radiator_a', 'thermal.radiator_b', 'thermal.radiator_c', 'thermal.radiator_d'],
    REC_DRV: ['store.datahall_a', 'store.ops_servers', 'store.havend', 'store.observatory', 'store.medical', 'store.labs', 'store.haven_a', 'records.incoming', 'records.observatory_plates'],
    LIFT_CTL: ['transport.spoke_a', 'transport.spoke_b', 'transport.spoke_c', 'transport.spoke_d', 'transport.spoke_e', 'transport.spoke_f', 'transport.central', 'transport.pod', ...((H.C && H.C.LEVEL_LIFTS) || []).map((l) => 'transport.level_' + l.id)],
    SCI_OBS: ['science.telescope', 'science.survey_imager'],
    WTR_TANK: ['water.potable', 'water.grey', 'water.condensate', 'water.reservoir', 'water.reserve'],
    HULLVENT: ['bnd.room.mh1_hullvent', 'bnd.room.mh2_hullvent', 'bnd.room.pwr_hullvent', 'bnd.room.switch_hullvent', 'bnd.room.eclss_hullvent', 'bnd.room.ops_hullvent', 'bnd.room.fab_hullvent', 'bnd.room.galley_hullvent', 'bnd.room.datahall_a_hullvent', 'bnd.room.datahall_d_hullvent', 'bnd.room.pipeway_a_hullvent', 'bnd.room.pipeway_c_hullvent', 'bnd.room.pipeway_d_hullvent'],
  };
  // Note: C-031: the belt circuit breaker of every bus that carries a belt unit, derived from the unit table (never typed).
  KNOWN.PWR_CB.push(...[...new Set((H.C.BELTS || []).map((r) => 'power.cb.' + r.bus.split('.')[2] + '.belts'))]);
  const liveOf = (code) => (safe(() => OPS.equip.list((e) => !e.control && (e.interfaces || []).some((i) => i.code === code)), []) || []).map((e) => e.id);
  const eqOf = (code) => [...new Set((KNOWN[code] || []).concat(liveOf(code)))];
  const UP = (s) => String(s).toUpperCase().replace(/_/g, ' ');
  const panelAlive = () => !OPS.equip.get('fire.panel') || OPS.equip.alive('fire.panel');
  // Note: fire zones = FIR_DET members; the room zones keep their short keys (mh1 …) in the call point ids agreed with C12-PLANT-A.
  const ZONES = { mh1: 'Machine Hall 1', mh2: 'Machine Hall 2', pwr: 'Power Conditioning', switch: 'Switchgear & Storage', eclss: 'ECLSS-A', ops: 'Operations Centre', fab: 'Fabrication Hall', galley: 'Galley', datahall_a: 'Data Hall A', datahall_d: 'Data Hall D' };
  const detKey = (det) => det.replace('fire.det.', '');
  const zoneLabel = (k) => (k.startsWith('room_') ? ZONES[k.slice(5)] || UP(k.slice(5)) : k === 'home_core' ? 'Home Core' : UP(k).replace(/^RING S/, 'Ring sector ').replace(/^LOBBY /, 'Spoke lobby ').replace(/^SPOKE /, 'Spoke ').replace(/^PIPEWAY /, 'Pipeway ').replace('GARDEN', 'Garden').replace('SPINDLE', 'Spindle'));
  const DETS = eqOf('FIR_DET');
  const alarmOf = (det) => () => { const s = rd(det, 'state'); return rd(det, 'alarm') === true || (s && s !== 'normal' && s !== 'clear' && s !== 'idle') ? 2 : 0; };
  // Note: a zone without an isolation group (fire.none: spokes, garden, spindle) has nothing to close.
  const hasIso = (det) => { const v = rd(det, 'isolation'); return v ? v !== 'fire.none' : !/\.(spoke_[a-f]|garden|spindle)$/.test(det); };
  // Note: manual fire alarm call points (C12-PLANT-A binds them), beside each walkable zone's fire station; supplied by the fire panel.
  const CALL_ZONES = DETS.map(detKey).filter((k) => !/^(pipeway_|spoke_|spindle)/.test(k));
  const callpointId = (k) => 'fire.panel.alarm_' + (k.startsWith('room_') ? k.slice(5) : k) + '_button';
  const CALLPOINTS = CALL_ZONES.map((k) => {
    const lab = zoneLabel(k), room = k.startsWith('room_') ? k.slice(5) : null;
    const comp = room ? 'atm.room.' + room : k.startsWith('ring_') ? 'atm.ring.' + k.slice(5) : 'atm.' + k;
    // Note: room zones stand beside their own fire station; ring and lobby zones beside a walkway fire station of that compartment; Home Core beside the Haven A info console.
    const anchor = room ? 'station.fire.' + room : k === 'home_core' ? 'info.haven' : null;
    const zone = room || k === 'home_core' ? null : comp;
    return { id: 'station.callpoint.' + (room || k), label: 'Fire alarm call point · ' + lab, anchor, anchorZone: zone, area: lab, rows: 1, style: 'callpoint', powered: panelAlive, controls: [
      B(callpointId(k), 'FIRE ALARM|' + lab.toUpperCase(), 'Fire alarm call point · ' + lab, 'fire.panel', 'lifesupport', 'red', { guard: true, powered: panelAlive, lamp: () => ((safe(() => OPS.fire.detections(), []) || []).some((d) => d.compartment === comp) ? 2 : 0) }),
    ] };
  });
  // Note: fire panel zone module: ISOLATE (guarded, closes the zone boundaries) over RESET per zone; zones without isolation carry RESET only.
  const zoneCells = (dets) => {
    const iso = dets.filter(hasIso), rest = dets.filter((d) => !hasIso(d)), out = [];
    for (const det of iso) {
      const k = detKey(det), lab = zoneLabel(k).toUpperCase();
      out.push(B(k === 'room_galley' ? 'habitat.galley.isolate_button' : 'fire.panel.zone_' + k + '.isolate_button', 'ISOLATE|' + lab, 'Fire zone ' + zoneLabel(k) + ' · isolate', 'fire.panel', 'lifesupport', 'yellow', { guard: true, powered: panelAlive, lamp: devLamp(det, 'isolated', (v) => v === true) }));
      out.push(B('fire.panel.zone_' + k + '.reset_button', 'RESET|' + lab, 'Fire zone ' + zoneLabel(k) + ' · reset', 'fire.panel', 'lifesupport', 'blue', { powered: panelAlive, lamp: alarmOf(det), lampCol: 'red' }));
    }
    for (const det of rest) { const k = detKey(det), lab = zoneLabel(k).toUpperCase(); out.push(B('fire.panel.zone_' + k + '.reset_button', 'RESET|' + lab, 'Fire zone ' + zoneLabel(k) + ' · reset', 'fire.panel', 'lifesupport', 'blue', { powered: panelAlive, lamp: alarmOf(det), lampCol: 'red' })); }
    return out;
  };
  const isCompartment = (det) => /\.(room_|pipeway_)/.test(det);
  // Note: zone hull-vent key switches (C12-PLANT-A binds ON → vent_zone, OFF → repress_zone); the key is the guard; the lamp shows the hull vent valve open.
  const VENT_ZONES = KNOWN.HULLVENT.map((id) => id.slice(9, -9));
  const ventKey = (z) => KEY(z === 'fab' ? 'fire.panel.vent_fab_key' : 'fire.panel.vent_' + z + '_key', 'HULL VENT|' + (ZONES[z] || UP(z)).toUpperCase(), (ZONES[z] || UP(z)) + ' · hull vent key switch', 'ctl.lifesupport', 'lifesupport', { lamp: devLamp('bnd.room.' + z + '_hullvent', 'position', (v) => num(v) > 1), lampCol: 'red' });
  // Note: pump service selectors OFF | AUTO | HAND on every PUMP_CTL; the lamp shows the pump running.
  const pumpLamp = (p) => () => { const r = rd(p, 'running'); return (r === null ? num(rd(p, 'actual_speed')) > 0.01 : r === true) ? 1 : 0; };
  const PUMPS = eqOf('PUMP_CTL');
  const pumpLegend = (p) => (p.startsWith('thermal.pump_') ? 'PUMP ' + p.slice(13).toUpperCase() + '|LOOP ' + p.slice(13).toUpperCase() : p.startsWith('bnd.') ? 'LOCK PUMP|' + UP(p.slice(4, -5)) : UP(p.slice(6).replace(/^pump_/, '').replace('_pump', '')) + '|PUMP');
  const pumpSel = (p, host, sub) => SEL(p + '.service_switch', pumpLegend(p), (p.startsWith('thermal.pump_') ? 'Loop ' + p.slice(13).toUpperCase() + ' pump' : UP(p.split('.')[1]).toLowerCase().replace(/^./, (x) => x.toUpperCase())) + ' · service selector', host, sub, HOA, 'AUTO', { lamp: pumpLamp(p), lampCol: 'green' });
  const lockPump = (lock) => (PUMPS.includes(lock + '_pump') ? pumpSel(lock + '_pump', lock === 'bnd.hull_door_4' ? 'ctl.lifesupport' : 'docking.sequencer', lock === 'bnd.hull_door_4' ? 'lifesupport' : 'docking') : null);
  const GARDEN_PUMPS = PUMPS.filter((p) => p.startsWith('water.') && p !== 'water.pump_irrigation' && p !== 'water.pump_transfer');
  // Note: breaker CLOSE / OPEN pushbutton pair on each breaker front (Q16: all PWR_CB); lamps from the breaker's own state.
  const breaker = (cb) => {
    const tag = cb.replace('power.cb.', ''), name = UP(tag.split('.').slice(1).join(' '));
    return [
      B(cb + '.close_button', name + '|CLOSE  I', 'Breaker ' + tag + ' · close', 'ctl.power', 'power', 'green', { lamp: cbLamp(cb, true), lampCol: 'red' }),
      B(cb + '.open_button', name + '|OPEN  O', 'Breaker ' + tag + ' · open', 'ctl.power', 'power', 'red', { lamp: cbLamp(cb, false), lampCol: 'green' }),
    ];
  };
  const CBS = eqOf('PWR_CB');
  const BOARDS = [...new Set(CBS.map((cb) => cb.split('.')[2]))];
  // Note: transfer-switch selectors only for circuits with a PWR_CABLE alternate route (CIRCUIT is not equipment); alternate = the preceding sector bus.
  const ALT_BUS = { s1: 's6', s2: 's1', s3: 's2', s4: 's3', s5: 's4', s6: 's5' };
  const SRC_CIRCUITS = eqOf('PWR_CABLE').filter((id) => /^power\.cable\.s[1-6]\.hull$/.test(id)).map((id) => id.replace('power.cable.', 'power.circuit.'));
  const srcSel = (cid) => { const b = cid.split('.')[2]; return SEL(cid + '.source_selector', UP(b + ' ' + cid.split('.')[3]) + ' FEED|SOURCE', 'Sector ' + b.slice(1) + ' ' + cid.split('.')[3] + ' circuit · source selector', 'ctl.power', 'power', [b.toUpperCase(), ALT_BUS[b].toUpperCase()], b.toUpperCase()); };
  // Note: lighting circuit mode selectors OFF | AUTO (design schedule) | ON for the circuits without a local switch; the lamp shows light on the circuit.
  const LIGHT_LOCAL = new Set(['lighting.core', 'lighting.garden', 'lighting.crop_bays']);
  const lightSel = (l) => SEL(l + '.mode_selector', 'LIGHTING|' + UP(l.slice(9)), 'Lighting ' + l.slice(9) + ' · circuit mode selector', 'ctl.lighting', 'lighting', ['OFF', 'AUTO', 'ON'], 'AUTO', { lamp: devLamp(l, 'illuminance', (v) => num(v) > 1), lampCol: 'white' });
  const LIGHTS = eqOf('LGT_CTL').filter((l) => !LIGHT_LOCAL.has(l));
  const lightBoard = (l) => (l.startsWith('lighting.ring_') ? l.slice(14) : l === 'lighting.spokes' ? 'spokes' : null);
  const BOARD_STATIONS = BOARDS.map((b) => ({ id: 'station.board.' + b, label: 'Switchboard ' + b.toUpperCase() + ' · bus ' + b.toUpperCase() + ' ±6 kV DC', anchor: 'term.power.prog', rows: 2, controls: [
    ...CBS.filter((cb) => cb.split('.')[2] === b).flatMap(breaker),
    ...SRC_CIRCUITS.filter((c) => c.split('.')[2] === b).map(srcSel),
    ...LIGHTS.filter((l) => lightBoard(l) === b).map(lightSel),
  ] }));
  // Note: lighting circuits without a board of their own stand on the first board so no member is left out.
  for (const l of LIGHTS) if (!BOARDS.includes(lightBoard(l)) && BOARD_STATIONS[0]) BOARD_STATIONS[0].controls.push(lightSel(l));
  // Note: F4: the board of the power terminal's own sector is placed first, so it stands nearest to that terminal (the ids and controls are unchanged).
  { const pt = OPS.term && OPS.term.get ? OPS.term.get('term.power.prog') : null, own = pt ? 'station.board.s' + ((pt.sector | 0) + 1) : null, bi = BOARD_STATIONS.findIndex((b) => b.id === own); if (bi > 0) BOARD_STATIONS.unshift(...BOARD_STATIONS.splice(bi, 1)); }
  // Note: per-loop thermal service column: RESTORE CONFIG, COOLANT TOP-UP, NH3 ISOLATE (null = empty cell where a loop has no ammonia line).
  const LOOPS = eqOf('THM_LOOP').map((l) => l.slice(13));
  const NH3 = eqOf('THM_NH3');
  const THERMAL_CELLS = LOOPS.flatMap((k) => [
    B('thermal.controller_' + k + '.restore_button', 'LOOP ' + k.toUpperCase() + '|RESTORE CONFIG', 'Loop ' + k.toUpperCase() + ' controller · restore configuration', 'ctl.thermal', 'thermal', 'blue'),
    B('thermal.loop_' + k + '.top_up_button', 'LOOP ' + k.toUpperCase() + '|COOLANT TOP-UP', 'Loop ' + k.toUpperCase() + ' · coolant top-up', 'ctl.thermal', 'thermal', 'white'),
    NH3.includes('thermal.nh3_line_' + k) ? B('thermal.nh3_line_' + k + '.isolate_button', 'NH3 LINE ' + k.toUpperCase() + '|ISOLATE', 'Ammonia line ' + k.toUpperCase() + ' · isolate', 'ctl.thermal', 'thermal', 'red', { guard: true, lamp: devLamp('thermal.nh3_line_' + k, 'isolated', (v) => v === true), lampCol: 'yellow' }) : null,
  ]);
  const robotLamp = (r) => devLamp(r, 'state', (v) => v && v !== 'docked' && v !== 'idle');
  const robotStop = (r, host, sub) => B(r + '.stop_button', UP(r.slice(7)).replace('SERVICE UNIT ', 'ROBOT ').replace('HULL CRAWLER ', 'CRAWLER ') + '|STOP', UP(r.slice(7)).toLowerCase().replace(/^./, (x) => x.toUpperCase()) + ' · stop work', host, sub, 'red', { lamp: robotLamp(r), lampCol: 'white' });
  const ROBOTS = eqOf('ROB_SVC');
  const RADS = eqOf('THM_RAD').map((r) => r.slice(17));
  // Note: hull mission routes as the docking sequencer documents them (84 MISSION values).
  const ROUTES = { s4: ['HULL SURVEY', 'SECTOR 4'], s6: ['HULL SURVEY', 'SECTOR 6'], radiator_b: ['SURVEY', 'RADIATOR B'], spindle: ['SURVEY', 'SPINDLE'] };
  // Note: hull crawler survey missions, one button per documented route.
  const survey = (k) => B('docking.sequencer.survey_' + k + '_button', ROUTES[k].join('|'), 'Hull crawler · ' + ROUTES[k].join(' ').toLowerCase() + ' mission', 'ctl.docking', 'docking', 'white');
  const lockCycle = (lock, legend, label, host, sub) => B(lock + '.cycle_button', legend, label, host, sub, 'yellow', { lamp: lockLamp(lock) });
  // Note: records replication (REC_DRV.replicate) per store to the Haven D backup; Haven D replicates to Haven A.
  const STORES = eqOf('REC_DRV');
  const replicate = (s) => B(s + '.replicate_button', 'REPLICATE ' + UP(s.split('.')[1]).replace('OPS SERVERS', 'OPS SRV').replace('OBSERVATORY PLATES', 'PLATES') + '|→ ' + (s === 'store.havend' ? 'HAVEN A' : 'HAVEN D'), 'Records ' + s + ' · replicate to ' + (s === 'store.havend' ? 'Haven A' : 'Haven D'), 'ctl.computers', 'computers', 'white');
  const LIFT_SPOKES = eqOf('LIFT_CTL').filter((l) => /^transport\.spoke_[a-f]$/.test(l)).map((l) => l.slice(16));
  const TANKS = ['RESERVE', 'RESERVOIR', 'POTABLE', 'GREY', 'CONDENSATE'].filter((t) => eqOf('WTR_TANK').includes('water.' + t.toLowerCase()));
  // Note: G16: one EMERGENCY RELEASE station per face of every gate, generated from the gate table (no gate special-cased); A = low-s face, B = high-s face; fixed pose against the wall beside the main pedestrian leaf (pure geometry, shared with the route check).
  // Note: RC-S6: the cabinet stands beside the dP gauge disc, not in front of it: its lateral position clears the disc (20-structure GATE_KIT) by the half width of the header plate (2 x hw + 0.6 m with the one-cell hw 0.2) and a margin.
  const GATE_REL_OFF = 0.65, GATE_REL_PLATE_HALF = 0.5, GATE_REL_MARGIN = 0.1;
  const gateKit = () => (H.structure && H.structure.gateKit) || { gaugeY: 4.65, gaugeR: 0.2 };
  const gateRelY = () => gateKit().gaugeY + gateKit().gaugeR + GATE_REL_PLATE_HALF + GATE_REL_MARGIN;
  const gatePose = (gi, face) => { const sg = face === 'a' ? -1 : 1; return { s: H.C.GATE_THETA[gi] * H.C.R_FLOOR + sg * GATE_REL_OFF, y: gateRelY(), n: [sg, 0], base: H.C.R_FLOOR }; };
  // Note: F-OPS-10: the release state is its own throttled view, not part of the collision view world.gate.
  // Note: relProbe is a test seam (OPS.panelControls.drawPlateDebug): a stand-in release view for one plate drawing.
  let relProbe = null;
  const relOfGate = (gi) => (relProbe ? relProbe(gi) : safe(() => OPS.world.gateRelease(gi), null));
  // Note: RC17-shots2-2: the release cabinet runs on its own battery (always lit), so a dead gate circuit shows as a footer cue with the battery cycles left; null while the gate circuit supplies the unit.
  const relCue = (gi) => { const r = relOfGate(gi); return r && r.supplied === false ? { text: 'NO GATE SUPPLY · BATTERY ' + r.cycles + '/' + r.capacity, ink: '#b3261e' } : null; };
  const GATE_STATIONS = (H.C.GATE_TAGS || []).flatMap((tag, gi) => ['a', 'b'].map((f) => {
    const nm = H.C.GATE_NAMES[gi], id = 'bnd.gate_' + tag + '.release_' + f + '_button';
    // Note: the unit has its own battery: the control and its plate are supplied without the gate circuit (powered: always); lamp steady while a cycle runs, flashing when the battery is depleted, else the G4 feedback lamp.
    const lamp = () => { const r = relOfGate(gi); return !r ? 0 : r.state === 'released' ? 1 : r.state === 'depleted' ? 2 : statusOf(ALL.get(id)).lamp; };
    return { id: 'station.gate_' + tag + '_' + f, label: 'Gate ' + nm + ' · emergency release · side ' + f.toUpperCase(), area: 'Ring Deck · gate ' + nm, fixed: gatePose(gi, f), style: 'release', gate: gi, rows: 1, powered: () => true, foot: 'Gate ' + nm + ' · side ' + f.toUpperCase(), cue: () => relCue(gi), controls: [
      B(id, 'EMERGENCY|RELEASE', 'Gate ' + nm + ' · emergency release (side ' + f.toUpperCase() + ')', null, 'boundaries', 'red', { guard: true, powered: () => true, lampCol: 'yellow', lamp }),
    ] };
  }));
  // Note: C-031 G15.7: belt control stations at both ends of every unit and emergency-stop pull stations along both lane edges, all generated from the unit table (H.C.BELTS, H.opsBelts.ctlIds); fixed poses beside the lane at |y| = passage + 0.55, facing the lane.
  const BELT_Y = 0.55, BELT_END_IN = 9, BELT_ALT = [2, -2, 4, -4, 6, -6, 8, -8, 12, -12, 16, -16];
  const beltPose = (row, s, alt) => {
    const sg = row.y < 0 ? -1 : 1, base = { s: ((s % (2 * Math.PI * H.C.R_FLOOR)) + 2 * Math.PI * H.C.R_FLOOR) % (2 * Math.PI * H.C.R_FLOOR), y: sg * (H.C.LANE.passage + BELT_Y), n: [0, -sg], base: H.C.R_FLOOR };
    // Note: V-016: lane-edge stations stand free (walkway behind them), so their header is drawn on both faces.
    return { fixed: base, fixedAlt: alt ? BELT_ALT.map((d) => Object.assign({}, base, { s: base.s + d })) : [], free: true };
  };
  const beltTag = (row) => 'BELT ' + (row.n + 1);
  const beltLamp = (row) => devLamp(row.id, 'state', (v) => v === 'running' || v === 'starting');
  const BELT_STATIONS = (!H.opsBelts ? [] : H.C.BELTS.flatMap((row) => {
    const ids = H.opsBelts.ctlIds(row), up = row.dir > 0 ? row.s0 + BELT_END_IN : row.s1 - BELT_END_IN, down = row.dir > 0 ? row.s1 - BELT_END_IN : row.s0 + BELT_END_IN;
    const tag = beltTag(row), eLamp = devLamp(row.id, 'estop', (v) => v === true);
    const pulls = Array.from({ length: H.opsBelts.estopCount(row) }, (_, k) => Object.assign({ id: 'station.' + row.id.replace('transport.', '') + '.pull_' + (k + 1), label: row.label + ' · emergency stop pull station ' + (k + 1), area: 'Ring Deck · middle lane', style: 'release', rows: 1, powered: () => true, controls: [
      ADOPT(ids.estops[k], tag + '|E-STOP', 'red', { powered: () => true, lamp: eLamp, lampCol: 'yellow' }),
    ] }, beltPose(row, H.opsBelts.estopPos(row, k), true)));
    return [
      Object.assign({ id: 'station.' + row.id.replace('transport.', '') + '.up', label: row.label + ' · control station (entry)', area: 'Ring Deck · middle lane', rows: 2, controls: [
        ADOPT(ids.service, tag + '|SERVICE', 'black', { lamp: beltLamp(row), lampCol: 'green' }),
        ADOPT(ids.start, tag + '|START', 'green', { lamp: beltLamp(row), lampCol: 'green' }),
        ADOPT(ids.speed, tag + '|SPEED', 'white'),
        ADOPT(ids.reset, tag + '|E-STOP RESET', 'blue', { guard: true, powered: () => true, lamp: () => (eLamp() ? 2 : 0), lampCol: 'yellow' }),
      ] }, beltPose(row, up, true)),
      Object.assign({ id: 'station.' + row.id.replace('transport.', '') + '.down', label: row.label + ' · control station (exit)', area: 'Ring Deck · middle lane', rows: 1, controls: [
        ADOPT(ids.stop, tag + '|STOP', 'red', { lamp: () => 0 }),
        ADOPT(ids.estops[ids.estops.length - 1], tag + '|E-STOP', 'red', { powered: () => true, lamp: eLamp, lampCol: 'yellow' }),
      ] }, beltPose(row, down, true)),
      ...pulls,
    ];
  }));
  const sciLamp = (s) => devLamp(s, 'state', (v) => v && v !== 'idle' && v !== 'parked');
  // Note: station = {id, label, anchor (terminal, panel or HAZ station id to stand beside) | anchorZone (walkway fire stations of that compartment), rows, controls (null = empty cell)}; ids agreed in notes/ops-requests.md.
  const STATIONS = [
    { id: 'station.ops', label: 'Operations routine panel', anchor: 'term.ops.main', rows: 2, controls: [
      ...LIFT_SPOKES.map((k) => B('transport.spoke_' + k + '.garden_call_button', 'SPOKE ' + k.toUpperCase() + '|→ GARDEN', 'Spoke ' + k.toUpperCase() + ' lift · send to garden', 'ctl.transport', 'transport', 'white')),
      B('ctl.ops.handover_button', 'WATCH|HANDOVER CHECK', 'Watch handover check', 'ctl.ops', 'computers', 'white'),
      CWACK('cw.ack.ops_main'),
    ] },
    { id: 'station.altops', label: 'Alternate Operations · C&W panel', anchor: 'term.ops.alt', rows: 1, controls: [CWACK('cw.ack.ops_alt')] },
    { id: 'station.comms', label: 'Receiver B reception panel', anchor: 'term.comms.prog', rows: 1, controls: [
      B('comms.receiver_b.receive_button', 'RECEIVE|NEXT CONTACT', 'Receiver B · receive next contact', 'ctl.comms', 'comms', 'green'),
      B('comms.receiver_b.hold_set_button', 'HOLD|FULL SET', 'Receiver B · hold full set', 'ctl.comms', 'comms', 'yellow'),
    ] },
    { id: 'station.receiver_service', label: 'Receiver B service panel · robot jobs', anchor: 'term.robotics.prog', rows: 3, controls: [
      B('comms.receiver_b.repair_button', 'REPAIR · LINK B|MAIN', 'Receiver B · repair service link (main)', 'ctl.robotics', 'robotics', 'blue'),
      B('comms.receiver_b.repair_backup_button', 'REPAIR · LINK B2|BACKUP', 'Receiver B · repair service link B2 (backup)', 'ctl.robotics', 'robotics', 'blue'),
      // Note: G9: one REPAIR control for every other registered control-link slot (A, C, D primary links); the control starts the installed binding of the slot.
      ...Object.entries((OPS.services && OPS.services.SLOTS) || {}).filter(([, s]) => !s.legacyBinding && s.repairControl).map(([sid, s]) => B(s.repairControl, 'REPAIR · LINK ' + sid.replace(/^.*_/, '').toUpperCase() + '|' + String(s.role || 'link').toUpperCase(), 'Service connection ' + sid.replace(/^.*_/, '').toUpperCase() + ' · repair control link (' + (s.role || 'link') + ')', 'ctl.robotics', 'robotics', 'blue')),
      ...RADS.map((k) => B('robots.service_unit_a.inspect_radiator_' + k + '_button', 'INSPECT|RADIATOR ' + k.toUpperCase(), 'Service unit A · inspect radiator ' + k.toUpperCase(), 'ctl.robotics', 'robotics', 'white')),
      ...ROBOTS.filter((r) => r.startsWith('robots.service_unit_')).map((r) => robotStop(r, 'ctl.robotics', 'robotics')),
    ] },
    { id: 'station.fab', label: 'Fabricator A job panel', anchor: 'term.robotics.prog', rows: 1, controls: [
      B('fab.printer_a.start_button', 'START JOB|CL-2 LINK MODULE', 'Fabricator A · start job', 'ctl.fabrication', 'fabrication', 'green', { lamp: devLamp('fab.printer_a', 'state', (v) => v && v !== 'idle' && v !== 'off') }),
      B('fab.printer_a.stop_button', 'FABRICATOR|STOP', 'Fabricator A · stop job', 'ctl.fabrication', 'fabrication', 'red', { lamp: () => 0 }),
    ] },
    { id: 'station.computers', label: 'Records replication panel', anchor: 'term.computers.prog', rows: 2, controls: [
      B('store.ops_servers.copy_haven_d_button', 'COPY COMMS LOG|→ HAVEN D', 'Ops servers · copy comms log to Haven D', 'ctl.computers', 'computers', 'white'),
      ...STORES.map(replicate),
    ] },
    { id: 'station.fire', label: 'Fire panel · manual release', anchor: 'term.computers.prog', rows: 2, controls: [
      ...eqOf('FIR_MIST').map((m) => { const z = m.slice(10), lab = ZONES[z] || UP(z); return B(m + '.release_button', 'MIST RELEASE|' + lab.toUpperCase(), 'Water mist · ' + lab + ' · manual release', 'fire.panel', 'lifesupport', 'red', { guard: true, lamp: mistLamp(m) }); }),
      B('fire.panel.silence_button', 'ALARM|SILENCE', 'Fire panel · silence', 'fire.panel', 'lifesupport', 'yellow', { lamp: () => 0 }),
      B('fire.panel.reset_button', 'PANEL|RESET', 'Fire panel · reset', 'fire.panel', 'lifesupport', 'blue', { lamp: () => 0 }),
    ] },
    { id: 'station.fire_zones_rooms', label: 'Fire panel · zone module · compartments', anchor: 'doc.ops', rows: 4, powered: panelAlive, controls: zoneCells(DETS.filter(isCompartment)) },
    { id: 'station.fire_zones_volumes', label: 'Fire panel · zone module · ring volumes', anchor: 'doc.ops', rows: 4, powered: panelAlive, controls: zoneCells(DETS.filter((d) => !isCompartment(d))) },
    { id: 'station.thermal', label: 'Loop service panel · loops A–D', anchor: 'term.thermal.prog', rows: 3, controls: THERMAL_CELLS },
    { id: 'station.pump_b_local', label: 'Loop B pump · local drive controls', anchor: 'panel.thermal.pump_b', rows: 1, controls: [
      ADOPT('panel.thermal.pump_b.start', 'PUMP B|START', 'green', { lamp: devLamp('thermal.pump_b', 'actual_speed', (v) => num(v) > 0.01) }),
      ADOPT('panel.thermal.pump_b.stop', 'PUMP B|STOP', 'red', { lamp: () => 0 }),
      ADOPT('panel.thermal.pump_b.speed', 'LOCAL|SPEED'),
    ] },
    { id: 'station.pumps', label: 'Loop pumps · local selectors', anchor: 'panel.thermal.pump_b', rows: 1, controls: PUMPS.filter((p) => p.startsWith('thermal.')).map((p) => pumpSel(p, 'ctl.thermal', 'thermal')) },
    ...BOARD_STATIONS,
    { id: 'station.water', label: 'Water plant · local panel', anchor: 'term.water.prog', rows: 2, controls: [
      B('water.reservoir.top_up_button', 'RESERVOIR|TOP-UP 5 m³', 'Reservoir · top-up 5 m³', 'ctl.water', 'water', 'white'),
      B('water.garden.irrigate_button', 'GARDEN|IRRIGATE', 'Garden · irrigation run', 'ctl.water', 'water', 'white'),
      B('water.garden.mist_button', 'GARDEN|MISTING', 'Garden · misting run', 'ctl.water', 'water', 'white'),
      B('water.controller.evening_button', 'FOUNTAINS|EVENING', 'Fountains · evening programme', 'ctl.water', 'water', 'white'),
      SW('water.fountains.service_switch', 'FOUNTAIN PUMPS|HOLD / RUN', 'Fountain pumps · service switch', 'ctl.water', 'water', 'on', { values: ['HOLD', 'RUN'] }),
      ...PUMPS.filter((p) => p === 'water.pump_irrigation' || p === 'water.pump_transfer').map((p) => pumpSel(p, 'ctl.water', 'water')),
    ] },
    { id: 'station.water_transfer', label: 'Tank transfer manifold', anchor: 'term.water.prog', rows: 2, controls: [
      SEL('water.transfer.source_selector', 'TRANSFER|FROM', 'Tank transfer · source selector', 'ctl.water', 'water', TANKS, TANKS[0]),
      SEL('water.transfer.target_selector', 'TRANSFER|TO', 'Tank transfer · target selector', 'ctl.water', 'water', TANKS, TANKS[1] || TANKS[0]),
      B('water.transfer.start_button', 'TRANSFER|START', 'Tank transfer · start', 'ctl.water', 'water', 'green', { lamp: pumpLamp('water.pump_transfer') }),
      B('water.transfer.stop_button', 'TRANSFER|STOP', 'Tank transfer · stop', 'ctl.water', 'water', 'red', { lamp: () => 0 }),
    ] },
    { id: 'station.water_pumps', label: 'Garden water features · pump selectors', anchor: 'term.water.prog', rows: 3, controls: GARDEN_PUMPS.map((p) => pumpSel(p, 'ctl.water', 'water')) },
    { id: 'station.lifesupport', label: 'Atmosphere control · protected controls', anchor: 'term.lifesupport.prog', rows: 1, controls: [
      SEL('lss.eclss_a.unit_selector', 'ECLSS UNIT|SELECT', 'ECLSS · unit selector', 'ctl.lifesupport', 'lifesupport', ['A', 'AUTO', 'B'], 'AUTO'),
      SEL('lss.eclss_a.sector_isolation_selector', 'SECTOR|ISOLATION', 'ECLSS-A · sector isolation selector', 'ctl.lifesupport', 'lifesupport', ['NONE', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6'], 'NONE'),
    ] },
    { id: 'station.vent_keys', label: 'Zone hull vent · key switches', anchor: 'term.lifesupport.prog', rows: 2, controls: VENT_ZONES.map(ventKey) },
    { id: 'station.science', label: 'Telescope exposure panel', anchor: 'term.science.prog', rows: 2, controls: [
      B('science.telescope.expose_button', 'EXPOSE|THALIA LIMB', 'Telescope · expose Thalia limb series', 'ctl.science', 'science', 'green', { lamp: sciLamp('science.telescope') }),
      B('science.telescope.stop_button', 'EXPOSURE|STOP', 'Telescope · stop exposure', 'ctl.science', 'science', 'red', { lamp: () => 0 }),
      B('science.telescope.bracket_compact_button', 'BRACKET|COMPACT', 'Telescope · bracketed series (compact)', 'ctl.science', 'science', 'green'),
      B('science.telescope.bracket_long_button', 'BRACKET|LONG', 'Telescope · bracketed series (long)', 'ctl.science', 'science', 'green'),
      ...eqOf('SCI_OBS').filter((s) => s !== 'science.telescope').flatMap((s) => [
        B(s + '.expose_button', 'EXPOSE|' + UP(s.slice(8)), UP(s.slice(8)).toLowerCase() + ' · expose', 'ctl.science', 'science', 'green', { lamp: sciLamp(s) }),
        B(s + '.stop_button', UP(s.slice(8)) + '|STOP', UP(s.slice(8)).toLowerCase() + ' · stop exposure', 'ctl.science', 'science', 'red', { lamp: () => 0 }),
      ]),
    ] },
    { id: 'station.docking', label: 'Lock control · airlock and survey panel', anchor: 'term.docking.prog', rows: 2, controls: [
      ...Object.keys(ROUTES).map(survey),
      ...ROBOTS.filter((r) => !r.startsWith('robots.service_unit_')).flatMap((r) => [robotStop(r, 'ctl.docking', 'docking'), null]),
      lockCycle('bnd.hull_door_6', 'HULL ACCESS 6|CYCLE', 'Hull access 6 airlock · cycle', 'docking.sequencer', 'docking'), lockPump('bnd.hull_door_6'),
      lockCycle('bnd.port_a', 'DOCKING PORT A|CYCLE', 'Docking port A airlock · cycle', 'docking.sequencer', 'docking'), lockPump('bnd.port_a'),
      lockCycle('bnd.port_b', 'DOCKING PORT B|CYCLE', 'Docking port B airlock · cycle', 'docking.sequencer', 'docking'), lockPump('bnd.port_b'),
    ] },
    { id: 'station.hull_door_4', label: 'Hull service door 4 · cycle station', anchor: 'panel.bnd.hull_door_4', rows: 1, controls: [
      lockCycle('bnd.hull_door_4', 'HULL DOOR 4|CYCLE', 'Hull service door 4 airlock · cycle', 'ctl.lifesupport', 'lifesupport'), lockPump('bnd.hull_door_4'),
    ] },
    { id: 'station.flight', label: 'Flight director · burn controls', anchor: 'term.flight.prog', rows: 1, controls: [
      KEY('flight.gnc.burn_arm_key', 'BURN|ARM', 'Main engine · burn arm key', 'ctl.flight', 'flight'),
      B('flight.gnc.burn_execute_button', 'BURN|EXECUTE', 'Main engine · execute burn', 'ctl.flight', 'flight', 'red', { guard: true }),
    ] },
    { id: 'station.garden', label: 'Grow hall · lighting and care panel', anchor: 'term.garden.prog', rows: 1, controls: [
      SW('lighting.garden.evening_switch', 'TERRACE LAMPS|EVENING / NIGHT', 'Terrace lamps · evening/night switch', 'ctl.lighting', 'lighting', 'off', { values: ['EVENING', 'NIGHT'] }),
      SW('lighting.crop_bays.manual_switch', 'CROP LIGHTS|AUTO / MANUAL', 'Crop bay lights · manual switch', 'ctl.lighting', 'garden', 'off', { values: ['AUTO', 'MAN'] }),
      B('garden.crop_bays.care_button', 'CARE|ROUNDS', 'Garden care rounds', 'ctl.garden', 'garden', 'white'),
    ] },
    // Note: sideFirst -1 tries the console's east side first, because the decorative wall box west of it (u -45..-35) is not a physics obstacle.
    { id: 'station.haven', label: 'Haven A shelter controls', anchor: 'term.ops.haven', rows: 1, sideFirst: -1, controls: [
      B('rad.refuge.home_core.shelter_button', 'HAVEN A|SHELTER', 'Haven A · shelter', 'ctl.lifesupport', 'radiation', 'yellow', { lamp: devLamp('rad.refuge.home_core', 'sealed', (v) => v === true) }),
      B('rad.refuge.home_core.release_button', 'HAVEN A|RELEASE', 'Haven A · release', 'ctl.lifesupport', 'radiation', 'green'),
      SEL('lighting.core.scene_selector', 'CORE LIGHTS|SCENE', 'Home Core lighting · scene selector', 'ctl.lighting', 'lighting', ['DAY', 'QUIET'], 'DAY'),
      CWACK('cw.ack.haven_a'),
    ] },
    ...CALLPOINTS,
    ...GATE_STATIONS,
    ...BELT_STATIONS,
  ];
  const DOC_OF = { thermal: 'doc.thermal', power: 'doc.power', lighting: 'doc.power', lifesupport: 'doc.lifesupport', radiation: 'doc.lifesupport', water: 'doc.water', garden: 'doc.garden', robotics: 'doc.robotics', fabrication: 'doc.robotics', science: 'doc.science', docking: 'doc.docking', comms: 'doc.ops', computers: 'doc.ops', transport: 'doc.ops', flight: 'doc.ops', boundaries: 'doc.lifesupport' };
  const PROG_OF = { thermal: 'term.thermal.prog', power: 'term.power.prog', lighting: 'term.power.prog', lifesupport: 'term.lifesupport.prog', radiation: 'term.lifesupport.prog', water: 'term.water.prog', garden: 'term.garden.prog', robotics: 'term.robotics.prog', fabrication: 'term.robotics.prog', science: 'term.science.prog', docking: 'term.docking.prog', comms: 'term.comms.prog', computers: 'term.computers.prog', transport: 'term.transport.prog', flight: 'term.flight.prog', boundaries: 'term.lifesupport.prog' };
  // Note: F4 groups: a group fills whole plate columns, so REPAIR · LINK controls stand apart from INSPECT / STOP on the same panel (control ids and legends unchanged).
  const GROUPS = { 'station.receiver_service': [(c) => /^REPAIR/.test(c.legend || '')] };
  for (const st of STATIONS) {
    const tests = GROUPS[st.id];
    if (!tests) continue;
    const used = new Set(), out = [];
    for (const t of tests) {
      const g = st.controls.filter((c) => c && !used.has(c) && t(c));
      g.forEach((c) => used.add(c)); out.push(...g);
      while (out.length % st.rows) out.push(null);
    }
    out.push(...st.controls.filter((c) => c && !used.has(c)));
    st.controls = out;
  }
  const ALL = new Map();
  const STN = new Map();
  for (const st of STATIONS) {
    st.damaged = false;
    STN.set(st.id, st);
    // Note: cells keep the plate layout (null = empty cell); controls are the real ones.
    st.cells = st.controls;
    st.controls = st.cells.filter(Boolean);
    st.cells.forEach((c, i) => { if (c) c.cell = i; });
    const a = st.anchor ? OPS.term.get(st.anchor) : null;
    st.sector = a ? a.sector : 0;
    if (!a && !st.area) H.warn('95-ops-controls: anchor ' + st.anchor + ' of ' + st.id + ' is not a terminal');
    st.bus = 'power.bus.s' + ((st.sector | 0) + 1);
    for (const c of st.controls) {
      if (ALL.has(c.id)) { H.warn('95-ops-controls: duplicate control ' + c.id + ' on ' + st.id); continue; }
      c.station = st; ALL.set(c.id, c);
    }
    st.controls = st.controls.filter((c) => c.station === st);
  }
  const valuesOf = (c) => (c.kind === 'selector' ? c.values : ['off', 'on']);
  // Note: registers every control as equipment; an id another owner already registered is left to them.
  function register(onlyMissing) {
    if (!OPS.controls || !OPS.controls.add) { H.warn('95-ops-controls: H.ops.controls missing; controls not registered'); return 0; }
    let n = 0;
    for (const c of ALL.values()) {
      if (c.adopt) { adopt(c); continue; }
      const e = OPS.equip.get(c.id);
      if (e && onlyMissing && e.control && e.control.station === c.station.id) continue;
      if (e && !(e.control && e.control.station === c.station.id)) { if (!c.skipWarned) H.warn('95-ops-controls: ' + c.id + ' already registered by another owner; not re-added'); c.skipWarned = true; c.foreign = true; continue; }
      const a = OPS.term.get(c.station.anchor);
      OPS.controls.add({
        id: c.id, label: c.label, kind: c.kind, values: c.kind === 'selector' ? c.values.slice() : undefined, initial: c.initial,
        host: c.host, bus: c.station.bus, subsystem: c.sub, station: c.station.id, guard: !!c.guard, legend: c.legend.replace('|', ' · '), legendLines: c.legend.split('|'),
        location: { area: a ? a.area : c.station.area || null, room: (a ? a.room + ' · ' : '') + c.station.label, pos: c.pos || null },
        powered: c.powered || c.station.powered || undefined,
        pos: c.pos || null, normal: c.normal || null, docTerminal: DOC_OF[c.sub] || null, progTerminal: PROG_OF[c.sub] || null,
        alive: () => !c.station.damaged, groups: ['controls.' + c.station.id.replace('station.', '')],
      });
      n++;
    }
    return n;
  }
  // Note: takes kind/values/host from the owner's descriptor and records where the hardware is (station; pos after placement).
  function adopt(c) {
    const d = OPS.controls && OPS.controls.get(c.id);
    c.missing = !d;
    if (!d) return;
    Object.assign(c, { kind: d.kind, values: d.kind === 'selector' ? (d.values || []).slice() : c.kind === 'button' ? undefined : ['OFF', 'ON'], label: d.label, host: d.host, sub: d.subsystem });
    d.station = c.station.id;
    d.drawnBy = 'ops-controls';
    if (c.pos) d.pos = c.pos.slice();
  }
  register();

  // ------------------------------------------------------------ operation (the same path for E and for tests)
  const guardUntil = new Map();
  const heldUntil = new Map();
  const nowReal = () => (H.time && Number.isFinite(H.time.real) ? H.time.real : 0);
  function posOf(c) { const s = OPS.controls && OPS.controls.state(c.id); return s ? s.position : null; }
  function detent(c) {
    const p = posOf(c);
    if (c.kind === 'selector') return Math.max(0, c.values.indexOf(p));
    return p === 'on' ? 1 : 0;
  }
  // Note: action = undefined (press / toggle / next detent) | 'PRESSED' | 'ON' | 'OFF' | 'next' | 'prev' | 'lift' | detent label; ctx adds {by, local}.
  function operate(id, action, ctx) {
    const c = ALL.get(id);
    if (!c || !OPS.controls || c.foreign || c.missing) return null;
    const cx = Object.assign({ local: c.station.id }, ctx || {});
    if (c.kind === 'button') {
      if (c.guard && !(guardUntil.get(id) > nowReal())) {
        guardUntil.set(id, nowReal() + 8);
        if (action === 'lift') return { lifted: true };
      }
      if (action === 'lift') return { lifted: true };
      const hold = cx.hold;
      delete cx.hold;
      const ev = OPS.controls.press(id, cx, hold ? undefined : { hold: false });
      if (hold) heldUntil.set(id, nowReal() + 0.25);
      if (c.guard) guardUntil.set(id, nowReal() + 3);
      return ev;
    }
    if (c.kind === 'switch' || c.kind === 'key') {
      const on = action === 'ON' || action === 'on' ? true : action === 'OFF' || action === 'off' ? false : typeof action === 'string' && c.values.indexOf(action) >= 0 ? c.values.indexOf(action) === 1 : posOf(c) !== 'on';
      return OPS.controls.set(id, on, cx);
    }
    const i = detent(c), vals = c.values;
    let j = i;
    if (action === 'prev') j = Math.max(0, i - 1);
    else if (action === 'next' || action === undefined) j = Math.min(vals.length - 1, i + 1);
    else if (vals.indexOf(action) >= 0) j = vals.indexOf(action);
    if (j === i) return null;
    return OPS.controls.select(id, vals[j], cx);
  }
  function lampOf(c) {
    if (c.station.damaged || !(c.powered ? safe(c.powered, false) : stationPowered(c.station))) return 0;
    if (c.lamp) return safe(c.lamp, 0) || 0;
    if (c.kind !== 'button') return c.kind === 'selector' ? 0 : posOf(c) === 'on' ? 1 : 0;
    // Note: default button lamp follows the feedback model: steady while its work is active (run relay), pulsing only for a current blocked/failed press.
    return statusOf(c).lamp;
  }
  // ------------------------------------------------------------ G4 feedback model (ready / accepted / busy / blocked / failed / completed), derived only from the control's last event and its runs
  // Note: pulse is local presentation; viewing the work detail stops it but never acknowledges a C&W alarm.
  const viewedAt = new Map();
  const statusCache = new Map();
  const RANK = { completed: 1, accepted: 2, blocked: 3, failed: 4, busy: 5 };
  const reducedMotion = () => safe(() => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches, false);
  const mkStatus = (state, text, o) => Object.assign({ state, text, lamp: 0, since: null, detail: '', event: null }, o || {});
  const runActive = (r) => !!r && !r.ended && r.status !== 'done' && r.status !== 'failed' && r.status !== 'stopped';
  const diagTitle = (code) => { const d = OPS.diag && OPS.diag.get ? safe(() => OPS.diag.get(code), null) : null; return d && d.title && d.title !== code ? d.title : code; };
  const runOf = (id) => (id && OPS.runs && OPS.runs.get ? safe(() => OPS.runs.get(id), null) : null);
  function computeStatus(c) {
    if (c.station.damaged) return mkStatus('blocked', 'Out of order', { detail: 'The panel is damaged; contacts deliver nothing.' });
    if (!(c.powered ? safe(c.powered, false) : stationPowered(c.station))) return mkStatus('blocked', 'No supply', { detail: 'The panel has no supply.' });
    const s = OPS.controls && OPS.controls.state ? OPS.controls.state(c.id) : null;
    const ev = s && s.last && OPS.events && OPS.events.get ? OPS.events.get(s.last) : null;
    // Attention: a pressed control whose event is not mirrored yet (worker answer pending) must not read Ready.
    if (!ev && s && s.last) return mkStatus('accepted', 'Press sent', { detail: 'The simulation has not reported the result yet.', event: s.last });
    if (!ev) return mkStatus('ready', 'Ready');
    const fmt = (t) => OPS.clock.fmt(t);
    const pulse = viewedAt.get(c.id) === ev.id ? 0 : reducedMotion() ? 1 : 2;
    const base = { since: ev.t, event: ev.id };
    const idle = (why) => mkStatus('ready', 'Ready', Object.assign({ detail: why }, base));
    if (ev.status === 'undelivered') {
      const cur = !(OPS.equip.alive && OPS.equip.alive(c.id)) || !!(c.host && OPS.net && OPS.net.reachable && !OPS.net.reachable(c.id, c.host));
      return cur ? mkStatus('blocked', 'Blocked: ' + (ev.reason || 'not delivered'), Object.assign({ lamp: pulse, detail: 'Press at ' + fmt(ev.t) + ' was not delivered.' }, base)) : idle('Press at ' + fmt(ev.t) + ' was not delivered (' + (ev.reason || '—') + '); the cause has cleared.');
    }
    if (ev.status === 'rejected') return mkStatus('failed', 'Failed: ' + (ev.reason || 'rejected'), Object.assign({ lamp: pulse, detail: diagTitle(ev.reason) }, base));
    if (ev.status === 'no-receiver') {
      const none = !(OPS.events.subscribers && OPS.events.subscribers(c.id, '*').some((x) => x.kind !== 'native'));
      return none ? mkStatus('blocked', 'Blocked: no binding installed', Object.assign({ lamp: pulse, detail: 'Press at ' + fmt(ev.t) + ' started nothing.' }, base)) : idle('Press at ' + fmt(ev.t) + ' found no binding; one is installed now.');
    }
    let best = null;
    const take = (st) => { if (!best || RANK[st.state] > RANK[best.state]) best = st; };
    const ofRun = (run, late) => {
      const ended = fmt(run.ended === null || run.ended === undefined ? ev.t : run.ended);
      if (runActive(run)) return mkStatus('busy', 'Busy: ' + run.id, Object.assign({ lamp: 1, detail: late ? 'Press at ' + fmt(ev.t) + ' was not accepted while ' + run.id + ' is active.' : 'Work ' + run.id + ' is running.' }, base));
      if (run.status === 'done') return mkStatus('completed', 'Completed ' + ended, Object.assign({ detail: 'Run ' + run.id + ' ended normally.' }, base));
      if (run.status === 'stopped') return mkStatus('failed', 'Stopped ' + ended, Object.assign({ detail: 'Run ' + run.id + ' was stopped.' }, base));
      return mkStatus('failed', 'Failed: ' + ((run.diag && run.diag.code) || run.status), Object.assign({ lamp: pulse, detail: 'Run ' + run.id + (run.diag && run.diag.detail ? ' · ' + run.diag.detail : '') }, base));
    };
    for (const d of ev.delivered || []) {
      const note = String(d.result === null || d.result === undefined ? '' : d.result);
      if (d.error) {
        const m = /(\S+) active/.exec(note), act = m ? runOf(m[1]) : null;
        // Note: a press refused because work was active reports that work, even after it ended.
        if (d.error === 'R-RUN-0006') { if (act) take(ofRun(act, true)); continue; }
        take(mkStatus('blocked', 'Blocked: ' + diagTitle(d.error), Object.assign({ lamp: pulse, detail: d.error + (note ? ' · ' + note : '') }, base)));
        continue;
      }
      const run = runOf(d.result);
      if (run) { take(ofRun(run, false)); continue; }
      const q = /behind (\S+)/.exec(note), qr = q ? runOf(q[1]) : null;
      if (/^(queued|ignored)/.test(note) && runActive(qr)) take(mkStatus('busy', 'Busy: ' + qr.id, Object.assign({ lamp: 1, detail: note }, base)));
      else take(mkStatus('accepted', 'Accepted ' + fmt(ev.t), Object.assign({ detail: note || 'Delivered; no run was started.' }, base)));
    }
    if (!best) best = mkStatus('accepted', 'Accepted ' + fmt(ev.t), Object.assign({ detail: 'Delivered.' }, base));
    // Note: a bare acceptance fades to Ready after 30 s; completed and failed stay until the next press.
    if (best.state === 'accepted' && OPS.clock.t - ev.t > 30) return idle(best.text + '. ' + best.detail);
    return best;
  }
  // Note: cached per simulation time and viewed marker, so sampling many plates stays cheap.
  function statusOf(c) {
    const s0 = OPS.controls && OPS.controls.state ? OPS.controls.state(c.id) : null;
    const k = OPS.clock.t + '|' + (viewedAt.get(c.id) || '') + '|' + (s0 && s0.last || '') + '|' + (s0 ? s0.count : '');
    const hit = statusCache.get(c.id);
    if (hit && hit.k === k) return hit.st;
    const st = computeStatus(c);
    statusCache.set(c.id, { k, st });
    return st;
  }
  function stationPowered(st) {
    if (st.powered) return !!safe(st.powered, false);
    const b = OPS.power && OPS.power.bus ? safe(() => OPS.power.bus(st.bus), null) : null;
    return !b || !!b.energised;
  }
  // Note: plate layout constants live above the public API so headless callers (stations(), drawPlateDebug) never hit the temporal dead zone.
  const CELL_W = 0.17, CELL_H = 0.19, HD = 0.14, PLATE_Y = 1.24;
  // Note: V-054: LEGEND_FIT = share of the cell width a legend line may use; fitLegend returns the font string shrunk (never below 60 %) until the line fits maxW.
  const LEGEND_FIT = 0.94;
  function fitLegend(ctx, str, font0, px, wt, fam, maxW) {
    ctx.font = font0;
    const w = str ? ctx.measureText(str).width : 0;
    return w > maxW && maxW > 0 ? `${wt} ${Math.max(Math.round(px * 0.6), Math.floor((px * maxW) / w))}px ${fam}` : font0;
  }
  // Note: RM19-4: the one source of the cabinet top and legend plate height (stations(), placement, mesh builder, drawPlate, drawPlateDebug).
  const cabinetTop = (st) => PLATE_Y + (st.rows * CELL_H) / 2 + 0.14, plateH = (st) => st.rows * CELL_H + 0.08, HEADER_ROOM = 0.41;
  // Note: the physical reach of a plate, shared by the aim test and the Ops tablet: inside the station envelope (wide boards widen it) and on the front side of the plate.
  const reachDist = (eye, st) => { const w = 2 + (st.hw || 0); return (eye[0] - st.pos[0]) ** 2 + (eye[1] - st.pos[1]) ** 2 + (eye[2] - st.pos[2]) ** 2 <= w * w; };
  const reachSide = (eye, st, p) => (p[0] - eye[0]) * st.normal[0] + (p[1] - eye[1]) * st.normal[1] + (p[2] - eye[2]) * st.normal[2] <= 0;
  OPS.panelControls = {
    aimed: () => (pick ? { id: pick.c.id, station: pick.st.id, model: aimRingModel(zoneCode(pick.st.pz), m4.create()) } : null),
    aimTest: (eye, look) => { interactTest(eye, look); return OPS.panelControls.aimed(); },
    reachDist, reachSide,
    stations: () => STATIONS.map((s) => ({ dbg: s.dbg || null, id: s.id, label: s.label, anchor: s.anchor, bus: s.bus, placed: !!s.pos, fixed: !!s.fixed, wallClear: s.wallClear === undefined ? null : s.wallClear, pos: s.pos || null, normal: s.normal || null, stand: s.standPos || null, s: s.s, y: s.y, base: s.base, hw: s.hw || null, top: cabinetTop(s), free: !!s.free, style: s.style || null, rows: s.rows, pz: s.pz || 'ring', controls: s.controls.map((c) => c.id) })),
    list: () => [...ALL.values()].filter((c) => !c.missing).map((c) => ({ id: c.id, kind: c.kind, station: c.station.id, label: c.label, values: c.values || null, guard: !!c.guard, pos: c.pos || null, foreign: !!c.foreign, adopted: !!c.adopt })),
    operate,
    // Note: test seam: returns draw(ctx, o) that paints the plate of station `id` into a 2D context with relProbe = o.rel (a release view) and reports {w, h, sx, sy} in canvas px and px per m.
    drawPlateDebug: (id) => { const st = STATIONS.find((q) => q.id === id); if (!st) return null; return (ctx, o = {}) => { const W = st.hw * 2 - 0.024, ph = plateH(st), w = Math.round(512 * (W + 0.024) / 0.9), h = Math.round((w * ph) / W), saved = relProbe; relProbe = o.rel ? () => o.rel : saved; try { drawPlate(ctx, w, h, null, { st }); } finally { relProbe = saved; } return { w, h, sx: w / W, sy: h / ph }; }; },
    // Note: G22.3: true for a panel control whose station has no placed pose (or that is missing); ids without a panel station are placed by their own module and answer false.
    unplaced: (id) => { const c = ALL.get(id); return !!c && (!!c.missing || !c.pos); },
    lamp: (id) => { const c = ALL.get(id); return c ? lampOf(c) : null; },
    // Note: G4: { state: ready|accepted|busy|blocked|failed|completed, text, lamp 0|1|2, since, detail, event } for any registered control, or null.
    status: (id) => { const c = ALL.get(id); return c && !c.foreign && !c.missing ? Object.assign({}, statusOf(c)) : null; },
    // Note: stops the local pulse of the control's current blocked/failed press; text stays; this is not a C&W acknowledgement.
    acknowledgeView(id) { const c = ALL.get(id); const s = c && OPS.controls && OPS.controls.state(id); if (s && s.last) { viewedAt.set(id, s.last); statusCache.delete(id); } return !!(s && s.last); },
    guardOpen: (id) => guardUntil.get(id) > nowReal(),
    record(id) {
      const c = ALL.get(id);
      const r = OPS.controls && OPS.controls.record ? OPS.controls.record(id) : null;
      if (!c) return r;
      return Object.assign({}, r || {}, { station: c.station.id, stationLabel: c.station.label, anchor: c.station.anchor, legend: c.legend.replace('|', ' · '), legendLines: c.legend.split('|'), values: c.values || null, guard: !!c.guard, lamp: lampOf(c), status: statusOf(c), pos: c.pos || null });
    },
    // Note: other owners may mark a station physically damaged (fire, debris); its contacts then deliver nothing and its lamps go dark.
    damage(stationId, dmg = true) { const s = STN.get(stationId); if (s) s.damaged = !!dmg; },
    register,
    // Note: G16: pose {s, y, n, base} of the release station of gate gi on face 'a' or 'b' (pure geometry, available headless).
    gatePose,
  };
  H.addModule({
    name: 'ops-controls-reg',
    order: 99.8,
    headless: true,
    lateInit() {
      // Note: late equipment (other owners' registers) may have appeared after load; register anything still missing.
      register(true);
      OPS.persist.register('panelStations', {
        save: () => Object.fromEntries(STATIONS.filter((s) => s.damaged).map((s) => [s.id, { damaged: true }])),
        load(d) { for (const s of STATIONS) s.damaged = !!(d && d[s.id] && d[s.id].damaged); },
      });
      // Note: the viewed marker (control id to the press event it stopped pulsing for) rides in the save as its own tolerant part; no schema change, and only markers matching the control's current press are kept.
      OPS.persist.register('panelViewed', {
        save: () => Object.fromEntries([...viewedAt].filter(([id, ev]) => { const s = OPS.controls && OPS.controls.state ? OPS.controls.state(id) : null; return s && s.last === ev; })),
        load(d) { viewedAt.clear(); statusCache.clear(); for (const [id, ev] of Object.entries(d || {})) if (typeof ev === 'string') viewedAt.set(id, ev); },
      });
    },
  });

  if (typeof document === 'undefined' || !document.createElement || typeof window === 'undefined' || !window.getComputedStyle) return;

  // ------------------------------------------------------------ placement beside the anchor console (walk-in checked)
  const C = H.C, v3 = H.v3, m4 = H.m4;
  // Note: placement runs in the ring or the garden physics zone (garden call point at kiosk A); R, L and PZ follow the station being handled.
  let R = C.R_FLOOR, L = 2 * Math.PI * R, PZ = 'ring';
  const useZone = (z) => { PZ = z === 'garden' ? 'garden' : 'ring'; R = PZ === 'garden' ? C.GARDEN_RHO0 : C.R_FLOOR; L = 2 * Math.PI * R; return PZ; };
  const wrapD = (d) => ((((d + L / 2) % L) + L) % L) - L / 2;
  const placedBoxes = [];
  function obstacleHit(s, y, base, margin, ignoreTag) {
    const near = safe(() => H.phys.obstaclesNear(PZ, s, y, 3), []) || [];
    for (const o of near) {
      if (ignoreTag && o.tag === ignoreTag) continue;
      const ob = o.rho0 === undefined ? R : o.rho0;
      if (Math.abs(ob - base) > 1.2) continue;
      const ds = wrapD(s - o.s), dy = y - o.y;
      if (o.type === 'circle') { if (Math.hypot(ds, dy) < o.r + margin) return o; } else {
        const ca = Math.cos(o.angle || 0), sa = Math.sin(o.angle || 0);
        if (Math.abs(ds * ca + dy * sa) < o.hw + margin && Math.abs(-ds * sa + dy * ca) < o.hd + margin) return o;
      }
    }
    return null;
  }
  function floorAt(s, y, base, tol) {
    const g = safe(() => H.phys.groundBelow(H.geo.cyl(s / R, y, base - 1.0)), null);
    return !!g && Math.abs(g.rho - base) < tol;
  }
  function doorNear(s, y, base, r) {
    for (const d of (H.ring && H.ring.doors) || []) {
      const db = d.base === undefined ? R : d.base;
      if (Math.abs(db - base) > 1.5) continue;
      if (Math.hypot(wrapD(s - d.s), y - d.y) < r) return true;
    }
    return false;
  }
  // Note: box footprint test in the (s, y) plane; n = facing (toward the operator), w = width axis.
  function inBox(b, s, y, m) {
    const ds = wrapD(s - b.s), dy = y - b.y, a = ds * b.w[0] + dy * b.w[1], d = ds * b.n[0] + dy * b.n[1];
    return Math.abs(a) < b.hw + m && Math.abs(d) < b.hd + m;
  }
  // Note: G18: does the cabinet volume (width hw + header, depth HD, floor to topH) cut the rectangle or the 0.6 m in front of any registered wall label, display or panel? Returns its label or null (rule shared with the console placement via H.ringKit.wallLabelCut).
  function wallLabelWhy(c, base, hw, topH) {
    const n = c.n, w = [-n[1], n[0]], corners = [];
    for (const a of [-(hw + 0.3), hw + 0.3]) for (const b of [-(HD + 0.05), HD + 0.05]) for (const h of [0, topH]) corners.push(H.geo.cyl((c.s + w[0] * a + n[0] * b) / R, c.y + w[1] * a + n[1] * b, base - h));
    return H.ringKit && H.ringKit.wallLabelCut ? H.ringKit.wallLabelCut(corners, base) : null;
  }
  // Note: returns null when the footprint and its operator zone are free, else the reason (kept in st.dbg for tests).
  function footWhy(c, base, hw) {
    const n = c.n, w = [-n[1], n[0]];
    for (let a = -1; a <= 1; a += 0.25) for (const b of [-HD, 0, HD]) {
      const s = c.s + w[0] * a * hw + n[0] * b, y = c.y + w[1] * a * hw + n[1] * b;
      const o = obstacleHit(s, y, base, 0.03);
      if (o) return 'obst:' + (o.tag || o.type);
      if (placedBoxes.some((q) => Math.abs(q.base - base) < 1 && inBox(q, s, y, 0.03))) return 'station';
      if (!floorAt(s, y, base, 0.12)) return 'floor';
    }
    for (const [da, db] of [[0, 0.7], [0.3, 0.7], [-0.3, 0.7], [0, 1.1]]) {
      const s = c.s + w[0] * da + n[0] * db, y = c.y + w[1] * da + n[1] * db;
      const o = obstacleHit(s, y, base, 0.1);
      if (o) return 'front-obst:' + (o.tag || o.type);
      if (placedBoxes.some((q) => Math.abs(q.base - base) < 1 && inBox(q, s, y, 0.1))) return 'front-station';
      if (!floorAt(s, y, base, 0.25)) return 'front-floor';
    }
    if (doorNear(c.s, c.y, base, 2.0) || doorNear(c.s + n[0] * 0.8, c.y + n[1] * 0.8, base, 1.9)) return 'door';
    return null;
  }
  // Note: floor and pre-existing obstacles per 0.1 m world cell, cached across all station searches.
  const occCache = new Map();
  function staticBlocked(s, y, base, m) {
    const ks = Math.round((((s % L) + L) % L) * 10), ky = Math.round(y * 10), key = ks * 4096 + ky + '|' + Math.round(base) + '|' + m + PZ;
    let v = occCache.get(key);
    if (v === undefined) { v = !floorAt(s, y, base, 0.6) || !!obstacleHit(s, y, base, m, 'ops-controls'); occCache.set(key, v); }
    return v;
  }
  // Note: 0.2 m occupancy grid BFS around a window with clearance m (player radius 0.36 m; 0.45 m asks for a comfortable lane); extra = boxes treated as solid.
  function reach(a, b, base, extra, m = 0.45) {
    const cell = 0.2, pad = 5;
    const bs = a[0] + wrapD(b[0] - a[0]);
    const s0 = Math.min(a[0], bs) - pad, y0 = Math.min(a[1], b[1]) - pad;
    const W = Math.ceil((Math.abs(bs - a[0]) + 2 * pad) / cell) + 1, Hh = Math.ceil((Math.abs(b[1] - a[1]) + 2 * pad) / cell) + 1;
    if (W * Hh > 90000) return false;
    const occ = new Int8Array(W * Hh).fill(-1);
    const free = (i, j) => {
      if (i < 0 || j < 0 || i >= W || j >= Hh) return false;
      const k = j * W + i;
      if (occ[k] < 0) { const s = s0 + i * cell, y = y0 + j * cell; occ[k] = staticBlocked(s, y, base, m) || extra.some((q) => inBox(q, s, y, m)) || placedBoxes.some((q) => Math.abs(q.base - base) < 1 && inBox(q, s, y, m)) ? 1 : 0; }
      return occ[k] === 0;
    };
    const ci = (s, y) => [Math.round((s - s0) / cell), Math.round((y - y0) / cell)];
    const [ai, aj] = ci(a[0], a[1]), [bi, bj] = ci(bs, b[1]);
    // Note: a detour longer than twice the straight distance plus 3 m does not count as reachable (no corridor trips round furniture).
    const maxSteps = Math.ceil((2 * Math.hypot(bs - a[0], b[1] - a[1]) + 3) / cell);
    const dist = new Int32Array(W * Hh).fill(-1), q = [ai + aj * W];
    dist[q[0]] = 0;
    for (let qi = 0; qi < q.length; qi++) {
      const k = q[qi], i = k % W, j = (k - i) / W;
      if (Math.abs(i - bi) <= 1 && Math.abs(j - bj) <= 1) return true;
      if (dist[k] >= maxSteps) continue;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const i2 = i + di, j2 = j + dj, k2 = i2 + j2 * W;
        if (i2 < 0 || j2 < 0 || i2 >= W || j2 >= Hh || dist[k2] >= 0) continue;
        dist[k2] = dist[k] + 1;
        if (free(i2, j2)) q.push(k2);
      }
    }
    return false;
  }
  function roomOf(t) {
    const w = H.ring && H.ring.wings && H.ring.wings[t.wing];
    return w && w.rooms ? w.rooms.find((q) => q.label === t.room) || null : null;
  }
  // Note: anchor frame {s, y, base, n, aHW, standD, backs, room}: a placed console/panel, or a HAZ fire station (pos + yaw) for call points.
  function anchorFrame(st) {
    const t = OPS.term.get(st.anchor);
    if (t) {
      useZone('ring');
      if (!t.pos || !Number.isFinite(t.s)) return null;
      const tg = H.geo.tangent(t.pos), nT = v3.dot(t.normal, tg), nY = t.normal[1], nl = Math.hypot(nT, nY) || 1;
      const panel = t.role === 'panel', wallBack = t.wing === 'deck' || t.wing === 'lobbyA' ? 0 : panel ? 0.36 : 0.62;
      return { s: t.s, y: t.y, base: t.base, n: [nT / nl, nY / nl], aHW: panel ? 0.4 : 0.68, standD: panel ? 1.0 : 1.15, backs: wallBack ? [wallBack - 0.32, wallBack - 0.4] : [0], room: roomOf(t) };
    }
    const f = OPS.stations && OPS.stations.list ? (safe(() => OPS.stations.list(), []) || []).find((q) => q.id === st.anchor) : null;
    if (!f || !Array.isArray(f.pos)) return null;
    const p = f.pos, yaw = Number.isFinite(f.yaw) ? f.yaw : p[1] > 0 ? -Math.PI / 2 : Math.PI / 2;
    const rho = Math.hypot(p[0], p[2]);
    useZone(Number.isFinite(C.GARDEN_RHO0) && Math.abs(rho - C.GARDEN_RHO0) < 40 ? 'garden' : 'ring');
    const g = safe(() => H.phys.groundBelow(v3.add([0, 0, 0], p, v3.scale([0, 0, 0], H.geo.up(p), 1.0))), null);
    return { s: H.geo.theta(p) * R, y: p[1], base: g && Math.abs(g.rho - rho) < 2.5 ? g.rho : rho, n: [Math.cos(yaw), Math.sin(yaw)], aHW: 0.46, standD: 1.0, backs: [0, 0.15], room: null, pz: PZ };
  }
  OPS.panelControls.anchorFrame = (id) => { const st = STN.get(id); const f = st ? anchorFrame(st) : null; return f ? Object.assign({}, f, { room: f.room ? f.room.label : null, wing: (OPS.term.get(st.anchor) || {}).wing || null }) : null; };
  // Note: a zone-anchored station tries the walkway fire stations of its compartment, middle one first.
  function placeStation(st) {
    if (!st.anchorZone) return placeAt(st, false);
    const list = (safe(() => OPS.stations.list(), []) || []).filter((q) => q.kind === 'fire' && q.compartment === st.anchorZone).map((q) => q.id).sort();
    const idx = list.map((id) => parseInt(id.replace(/\D+/g, ''), 10));
    // Note: circular middle of the chunk indices (lobby A wraps from c92 to c03).
    const N = 96, ang = idx.map((i) => (2 * Math.PI * i) / N), mid = Math.atan2(ang.reduce((a, x) => a + Math.sin(x), 0), ang.reduce((a, x) => a + Math.cos(x), 0));
    const d = (i) => Math.abs(((((2 * Math.PI * i) / N - mid) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);
    const order = list.map((id, k) => [id, d(idx[k])]).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
    for (let k = 0; k < order.length; k++) { st.anchor = order[k]; if (placeAt(st, k < order.length - 1)) return true; }
    if (!order.length) H.warn('ops-controls: no fire station in ' + st.anchorZone + ' for ' + st.id);
    return false;
  }
  function placeAt(st, quiet) {
    const t = anchorFrame(st);
    if (!t) { if (!quiet) H.warn('ops-controls: anchor ' + st.anchor + ' not placed; ' + st.id + ' has no position'); return false; }
    const base = t.base, n = t.n, w = [-n[1], n[0]];
    const cols = Math.ceil(st.cells.length / st.rows);
    const hw = Math.max(0.2, (cols * CELL_W + 0.1) / 2 + 0.03);
    const aHW = t.aHW;
    const cands = [];
    // Note: room walls are ~0.25 m obstacle boxes on the wall line; the cabinet stands 0.32 m (0.4 m) off that line like the consoles.
    for (const d of [0.4, 0.75, 1.2, 1.8, 2.6, 3.5]) for (const sg of st.sideFirst === -1 ? [-1, 1] : [1, -1]) for (const back of t.backs) {
      const off = sg * (aHW + hw + d);
      cands.push({ s: t.s + w[0] * off - n[0] * back, y: t.y + w[1] * off - n[1] * back, n: n.slice() });
    }
    // Note: fallback spots on the other walls of the anchor's room, nearest first.
    const r = t.room;
    if (r) {
      const inw = r.inw, yH = r.y1 - 1.5 * inw, depth = Math.max(3, 2 * Math.abs(r.yc - yH)), yF = yH + inw * depth, OFF = 0.32;
      for (let s = r.s0 + 1.0; s <= r.s1 - 1.0; s += 0.8) { cands.push({ s, y: yH + inw * OFF, n: [0, inw], far: 1 }); cands.push({ s, y: yF - inw * OFF, n: [0, -inw], far: 1 }); }
      for (let dy = 1.0; dy <= depth - 1.0; dy += 0.8) { cands.push({ s: r.s0 + OFF, y: yH + inw * dy, n: [1, 0], far: 1 }); cands.push({ s: r.s1 - OFF, y: yH + inw * dy, n: [-1, 0], far: 1 }); }
    }
    const dist = (c) => Math.hypot(wrapD(c.s - t.s), c.y - t.y) + (c.far ? 1 : 0);
    const ordered = cands.filter((c) => !c.far).concat(cands.filter((c) => c.far).sort((a, b) => dist(a) - dist(b)));
    const aStand = [t.s + n[0] * t.standD, t.y + n[1] * t.standD];
    const door = r ? [r.door === null || r.door === undefined ? r.sc : r.door, r.y1 - 1.5 * r.inw + r.inw * 1.4] : null;
    let tries = 0;
    st.dbg = [];
    const topH = cabinetTop(st) + HEADER_ROOM;
    // Note: G18: first pass keeps the cabinet and its header clear of wall labels and displays; the second pass drops that rule so no station is ever left unplaced.
    for (const strict of [true, false]) for (const c of ordered) {
      if (tries > (strict ? 24 : 48)) break;
      const why = footWhy(c, base, hw) || (strict && wallLabelWhy(c, base, hw, topH) ? 'wall-label' : null);
      if (why) { if (st.dbg.length < 40) st.dbg.push(why); continue; }
      // Note: a fallback spot on the hall wall keeps 1.05 m beyond its edge clear of the room door centre line (door opening zone).
      if (door && c.far && r && Math.abs(c.y - (r.y1 - 1.5 * r.inw)) < 1.0 && Math.abs(wrapD(c.s - door[0])) < hw + 1.05) { st.dbg.push('door-zone'); continue; }
      const box = { s: c.s, y: c.y, n: c.n, w: [-c.n[1], c.n[0]], hw, hd: HD, base };
      if (inBox(box, aStand[0], aStand[1], 0.5)) { st.dbg.push('stand'); continue; }
      tries++;
      const stand = [c.s + c.n[0] * 0.75, c.y + c.n[1] * 0.75];
      if (!reach(aStand, stand, base, [box])) { st.dbg.push('reach-anchor'); continue; }
      if (door && !reach(door, aStand, base, [box], 0.36)) { st.dbg.push('reach-door'); continue; }
      placedBoxes.push(box);
      Object.assign(st, { s: c.s, y: c.y, n: c.n, base, hw, cols, box, pz: PZ, wallClear: strict });
      return true;
    }
    if (!quiet) H.warn('ops-controls: no free reachable spot for ' + st.id + ' beside ' + st.anchor);
    return false;
  }

  // Note: G16: a fixed-pose station (gate release) gets the same footprint and operator-zone tests as a searched one; a blocked spot is reported, never silently moved.
  function placeFixed(st) {
    useZone('ring');
    // Note: a fixed station may list alternative poses (fixedAlt, tried in order); a blocked primary is reported only when every alternative fails.
    let f = null, c = null, hw = 0, cols = 0, why = null;
    for (const cand of [st.fixed, ...(st.fixedAlt || [])]) {
      cols = Math.ceil(st.cells.length / st.rows); hw = Math.max(0.2, (cols * CELL_W + 0.1) / 2 + 0.03);
      c = { s: cand.s, y: cand.y, n: cand.n.slice() }; why = footWhy(c, cand.base, hw);
      if (!why) { f = cand; break; }
      if (cand === st.fixed) st.dbg = [why];
    }
    if (!f) { H.warn('ops-controls: ' + st.id + ' fixed spot blocked (' + st.dbg[0] + ')'); return false; }
    st.dbg = [];
    const box = { s: c.s, y: c.y, n: c.n, w: [-c.n[1], c.n[0]], hw, hd: HD, base: f.base };
    placedBoxes.push(box);
    Object.assign(st, { s: c.s, y: c.y, n: c.n, base: f.base, hw, cols, box, pz: PZ });
    return true;
  }

  // ------------------------------------------------------------ geometry: cabinets, heads, knobs, guards; plate legends on a lit panel
  const COL = { red: 0xc8312a, green: 0x2f8f4e, yellow: 0xe0b21e, blue: 0x2b62b8, white: 0xe8eaec, black: 0x24282c };
  const LAMP = { red: 0xff3a24, green: 0x3dff7a, yellow: 0xffc62a, blue: 0x5aa8ff, white: 0xfff4de, black: 0xfff4de };
  // Note: control cell centre in the station frame (x toward the operator, y up, z along the width); column-major fill so breaker pairs stack.
  function cellPos(st, k) {
    const col = Math.floor(k / st.rows), row = k % st.rows;
    // Note: station +z is the operator's left, so the first column sits at +z.
    const z = ((st.cols - 1) / 2 - col) * CELL_W;
    const y = PLATE_Y + ((st.rows - 1) / 2 - row) * CELL_H - 0.02;
    return [HD + 0.004, y, z];
  }
  const zoneCode = (pz) => (pz === 'garden' ? C.ZONE_GARDEN : C.ZONE_RING);
  // Note: SHADER-FIX (Q19): plates not built yet; any within PLATE_NEAR m (beyond the 60 m cabinet range) is built before the frame draws, others one per frame after Ready.
  const platesPending = [], PLATE_NEAR = 70;
  function buildPlate(q) {
    const { st, W, ph } = q;
    const pw = Math.min(2048, Math.max(512, Math.round((512 * W) / 0.9))), phx = Math.round((pw * ph) / (W - 0.024));
    const pn = H.panel.create(pw, Math.max(64, phx), drawPlate, { brightness: 0.9, auto: true, range: 9 });
    pn.st = st;
    pn.update(true);
    H.panel.place(pn, { pos: q.pc, normal: st.normal, up: q.up, width: W - 0.024, height: ph, zone: q.zone });
    st.panel = pn;
  }
  function flushPlates(all) {
    if (!platesPending.length) return;
    // Note: the camera moves to the player only in draw, so both count (a teleport or the first frame builds its surroundings at once).
    const cam = H.camera && H.camera.pos, pl = H.player && H.player.pos, R2 = PLATE_NEAR * PLATE_NEAR;
    for (let i = 0; i < platesPending.length; i++) {
      const q = platesPending[i];
      if (all || (!cam && !pl) || (cam && v3.distSq(cam, q.pc) < R2) || (pl && v3.distSq(pl, q.pc) < R2)) { platesPending.splice(i--, 1); try { buildPlate(q); } catch (e) { H.error('ops-controls plate ' + q.st.id, e); } }
    }
    for (let n = H.app.ready ? 1 : 0; n > 0 && platesPending.length; n--) { const q = platesPending.shift(); try { buildPlate(q); } catch (e) { H.error('ops-controls plate ' + q.st.id, e); } }
  }
  (H.app.flushDeferred || (H.app.flushDeferred = [])).push(() => flushPlates(true));
  (H.app.flushNear || (H.app.flushNear = [])).push(() => flushPlates(false));
  function buildMeshes() {
    const mbs = {};
    let mb = null;
    const col = (hex, rough, metal = 0, emis = 0) => mb.setColor(hex, rough).setMat(metal, emis, 0);
    const RBX = H.props && H.props.roundedBox ? (ctr, size, r) => H.props.roundedBox(mb, ctr, null, size, r, null, null, 1) : (ctr, size) => mb.box(ctr, size.map((x) => x / 2));
    const rotZ = m4.fromAxisAngle(m4.create(), [0, 0, 1], -Math.PI / 2);
    const dyn = [];
    for (const st of STATIONS) {
      if (!Number.isFinite(st.s)) continue;
      useZone(st.pz);
      mb = mbs[PZ] || (mbs[PZ] = new H.MeshBuilder(16384));
      mb.setZone(zoneCode(PZ));
      const pos = H.geo.cyl(st.s / R, st.y, st.base);
      const yaw = Math.atan2(st.n[1], st.n[0]);
      const M = H.geo.basis(pos, yaw);
      st.M = M;
      st.pos = pos;
      st.normal = v3.normalize([0, 0, 0], v3.add([0, 0, 0], v3.scale([0, 0, 0], H.geo.tangent(pos), st.n[0]), [0, st.n[1], 0]));
      st.standPos = H.geo.cyl((st.s + st.n[0] * 0.75) / R, st.y + st.n[1] * 0.75, st.base);
      const W = st.hw * 2, top = cabinetTop(st);
      mb.pushTransform(M);
      // Note: slim floor cabinet in the consoles' white/grey palette with the orange accent line; control plate on its face.
      col(0x8d949b, 0.55); mb.box([0, 0.04, 0], [HD - 0.01, 0.04, st.hw - 0.01]);
      // Note: fire alarm call points are signal red (ISO 7240-11 practice); other stations use the console white.
      col(st.style === 'callpoint' || st.style === 'release' ? 0xb8322a : 0xdfe3e6, 0.45); RBX([0, (top + 0.08) / 2, 0], [HD * 2, top - 0.08, W], 0.012);
      col(0xc9d0d6, 0.4); RBX([0, top + 0.012, 0], [HD * 2 + 0.02, 0.024, W + 0.02], 0.006);
      col(0xff7a1a, 0.4, 0, 0.3); mb.box([HD + 0.001, top - 0.03, 0], [0.002, 0.005, st.hw * 0.8]);
      // Note: legend plate frame (the lit legend sheet is the H.panel quad in front of it).
      const ph = plateH(st);
      col(0x3a4046, 0.5, 0.3); mb.box([HD + 0.001, PLATE_Y, 0], [0.002, ph / 2 + 0.012, st.hw - 0.012]);
      st.controls.forEach((c) => {
        if (c.missing) return;
        const p = cellPos(st, c.cell);
        c.local = p;
        const T = m4.fromTranslation(m4.create(), p);
        mb.pushTransform(T);
        mb.pushTransform(rotZ);
        // Note: local +Y after rotZ points along the station +x (out of the plate).
        if (c.kind === 'button') {
          col(0x2c3136, 0.4, 0.6); mb.cylinder(0.03, 0.012, 20, { y0: 0 });
          col(COL[c.col] || COL.black, 0.35); mb.cylinder(0.022, 0.022, 20, { y0: 0.012 });
          if (c.guard) { col(0xe0b21e, 0.5); for (const sz of [-1, 1]) mb.box([sz * 0.042, 0.02, 0], [0.004, 0.02, 0.04]); }
        } else if (c.kind === 'key') {
          col(0xb9bec3, 0.25, 0.9); mb.cylinder(0.026, 0.016, 20, { y0: 0 });
          col(0x1d2124, 0.5); mb.cylinder(0.006, 0.0165, 8, { y0: 0.001 });
        } else {
          col(0x2c3136, 0.4, 0.6); mb.cylinder(0.03, 0.01, 20, { y0: 0 });
        }
        mb.popTransform(); mb.popTransform();
        dyn.push({ c, st, p });
      });
      mb.popTransform();
      // Note: F4 header plate with the station name above the cabinet (not on fire call points).
      st.faceLow = PLATE_Y - plateH(st) / 2 - 0.012;
      if (st.style !== 'callpoint' && PZ === 'ring' && H.ringKit && H.ringKit.stationPlate) H.ringKit.stationPlate(mb, st, top);
      const ang = Math.atan2(st.n[0], -st.n[1]);
      H.phys.addObstacles(PZ, [{ type: 'box', s: st.s, y: st.y, hw: st.hw, hd: HD, angle: ang, hMax: top + 0.05, rho0: st.base, tag: 'ops-controls' }]);
      for (const c of st.controls) {
        c.pos = m4.transformPoint([0, 0, 0], M, c.local);
        c.normal = st.normal.slice();
        if (c.missing) continue;
        const d = OPS.controls && OPS.controls.get(c.id);
        if (d && !c.foreign) { d.pos = c.pos.slice(); d.normal = c.normal.slice(); const e = OPS.equip.get(c.id); if (e && e.location) e.location.pos = c.pos.slice(); }
      }
      // Note: the legend plate: engraved legends, lit lamp rings and detent indications drawn from the model.
      // Note: SHADER-FIX (Q19): the plate canvas is built in update() (near the camera before it is drawn, the rest after the first frame).
      if (H.panel && H.panel.create) platesPending.push({ st, W, ph, zone: zoneCode(PZ), up: H.geo.up(pos), pc: m4.transformPoint([0, 0, 0], M, [HD + 0.0035, PLATE_Y, 0]) });
    }
    for (const b of Object.values(mbs)) if (b.vertexCount) H.render.addStatic({ mesh: b.upload(), castShadow: true, maxDist: 60 });
    buildDynamics(dyn);
  }
  // Note: lit button heads, selector knobs, key blades and guard covers follow the control state each frame.
  function buildDynamics(list) {
    const litMesh = {}, T = m4.create();
    const rotZ = m4.fromAxisAngle(m4.create(), [0, 0, 1], -Math.PI / 2);
    const mk = (fn, z) => { const mb = new H.MeshBuilder(512); mb.setZone(z === undefined ? C.ZONE_RING : z); fn(mb); return mb.upload(); };
    // Note: one mesh per shape and render zone.
    const perZone = (fn) => { const m = {}; return (z) => m[z] || (m[z] = mk(fn, z)); };
    const lit = (k, z = C.ZONE_RING) => litMesh[k + z] || (litMesh[k + z] = mk((mb) => { mb.pushTransform(rotZ); mb.setColor(LAMP[k] || LAMP.white, 0.3).setMat(0, 0.9, 0); mb.cylinder(0.0225, 0.004, 20, { y0: 0.032 }); mb.popTransform(); }));
    // Note: knob bar along local +z at angle 0 (12 o'clock is local +y); rotation is about the plate normal (+x).
    const knob = perZone((mb) => { mb.setColor(0x1b1e21, 0.45).setMat(0, 0, 0); mb.box([0.022, 0, 0], [0.012, 0.026, 0.008]); mb.pushTransform(rotZ); mb.cylinder(0.019, 0.012, 16, { y0: 0.004 }); mb.popTransform(); mb.setColor(0xe8eaec, 0.4); mb.box([0.0345, 0.006, 0.0], [0.0006, 0.018, 0.0018]); });
    const keyM = perZone((mb) => { mb.setColor(0xc9a452, 0.3).setMat(0.9, 0, 0); mb.box([0.028, 0, 0], [0.012, 0.004, 0.0015]); mb.box([0.047, 0, 0], [0.008, 0.014, 0.003]); });
    const cover = perZone((mb) => { mb.setColor(0xc8312a, 0.4).setMat(0, 0, 0); mb.box([0.03, 0, 0], [0.018, 0.04, 0.04]); mb.setColor(0xe8eaec, 0.4); mb.box([0.0485, 0.0, 0.0], [0.0006, 0.004, 0.03]); });
    const ax = [1, 0, 0];
    const R0 = m4.create(), T0 = m4.create();
    // Note: V-054: an emissive ring (AIM_RING) marks the control the view points at; one shared dynamic per render zone, placed at the aimed control by the station frame.
    const ringM = perZone((mb) => { for (let i = 0; i < 16; i++) { mb.pushTransform(m4.fromAxisAngle(m4.create(), [1, 0, 0], (i / 16) * 2 * Math.PI)); mb.setColor(0xff7a1a, 0.3).setMat(0, 0.9, 0); mb.box([0.004, 0, AIM_RING], [0.0015, 0.0025, 0.0075]); mb.popTransform(); } });
    const aimModel = m4.create();
    for (const z of new Set(list.map((q) => zoneCode(q.st.pz)))) H.render.addDynamic({ mesh: ringM(z), castShadow: false, getModel: () => aimRingModel(z, aimModel) });
    for (const { c, st, p } of list) {
      const M = st.M, zc = zoneCode(st.pz);
      const base = m4.multiply(m4.create(), M, m4.fromTranslation(m4.create(), p));
      if (c.kind === 'button') {
        const k = c.lampCol || (c.col === 'black' ? 'white' : c.col);
        H.render.addDynamic({ mesh: lit(k, zc), castShadow: false, getModel: () => { if (!st.near) return null; const l = view.lamp.get(c.id); return l === 1 || (l === 2 && Math.floor(H.time.real * 2) % 2 === 0) ? base : null; } });
        if (c.guard) {
          const mOpen = m4.create(), mShut = m4.create();
          // Note: the flip cover hinges on its top edge; shut it covers the head, open it stands 105° up.
          m4.multiply(mShut, base, m4.fromTranslation(T0, [0, 0, 0]));
          const hinge = m4.multiply(m4.create(), base, m4.fromTranslation(m4.create(), [0, 0.04, 0]));
          m4.multiply(mOpen, hinge, m4.multiply(m4.create(), m4.fromAxisAngle(R0, [0, 0, 1], (105 * Math.PI) / 180), m4.fromTranslation(m4.create(), [0, -0.04, 0])));
          H.render.addDynamic({ mesh: cover(zc), castShadow: false, getModel: () => (!st.near ? null : guardUntil.get(c.id) > nowReal() ? mOpen : mShut) });
        }
      } else {
        // Note: first detent at the operator's left (positive rotation about +x turns toward station +z = left); a key turns from vertical OFF 90° clockwise.
        const n = valuesOf(c).length, span = c.kind === 'selector' ? Math.max(Math.PI / 2, Math.min(Math.PI, (n - 1) * (Math.PI / 4))) : Math.PI / 2;
        c.angles = valuesOf(c).map((_, i) => (c.kind === 'key' ? -i * (Math.PI / 2) : n > 1 ? span / 2 - (span * i) / (n - 1) : 0));
        const mats = c.angles.map((a) => m4.multiply(m4.create(), base, m4.fromAxisAngle(m4.create(), ax, a)));
        H.render.addDynamic({ mesh: c.kind === 'key' ? keyM(zc) : knob(zc), castShadow: false, getModel: () => (st.near ? mats[detent(c)] : null) });
      }
    }
    void T;
  }
  function drawPlate(ctx, w, h, S2, pn) {
    const st = pn.st;
    if (!st) { ctx.fillStyle = '#e9edf0'; ctx.fillRect(0, 0, w, h); return; }
    const on = stationPowered(st) && !st.damaged;
    // Note: an unsupplied plate is an unlit engraved sheet; brightness stays near the room's reflected light.
    pn.brightness = on ? 0.9 : 0.16;
    ctx.fillStyle = '#e9edf0'; ctx.fillRect(0, 0, w, h);
    const W = st.hw * 2 - 0.024, ph = plateH(st), sx = w / W, sy = h / ph;
    const S = S2 || H.panel.STYLE;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    st.controls.forEach((c) => {
      if (c.missing) return;
      const p = cellPos(st, c.cell);
      const cx = w / 2 - p[2] * sx, cy = h / 2 - (p[1] - PLATE_Y) * sy;
      const [l1, l2] = c.legend.split('|');
      // Note: V-054: a legend line never runs wider than its cell (LEGEND_FIT of the cell width): the font shrinks until the line fits, so neighbouring legends never touch.
      ctx.fillStyle = S.ink; ctx.font = fitLegend(ctx, l1, `600 ${Math.round(0.017 * sy)}px ${S.sans}`, 0.017 * sy, 600, S.sans, CELL_W * sx * LEGEND_FIT);
      ctx.fillText(l1, cx, cy - 0.066 * sy);
      ctx.fillStyle = S.dim; ctx.font = fitLegend(ctx, l2 || '', `500 ${Math.round(0.014 * sy)}px ${S.sans}`, 0.014 * sy, 500, S.sans, CELL_W * sx * LEGEND_FIT);
      if (l2) ctx.fillText(l2, cx, cy + 0.07 * sy);
      // Note: G4: a push-button shows its persistent state word between lamp ring and legend; other controls list it in the bottom strip.
      const sw = on && c.kind === 'button' ? STATUS_WORD[(view.stat.get(c.id) || {}).state] : null;
      if (sw) { ctx.fillStyle = STATUS_INK[view.stat.get(c.id).state]; ctx.font = `700 ${Math.round(0.011 * sy)}px ${S.mono}`; ctx.fillText(sw, cx, cy + 0.05 * sy); }
      const lamp = on ? view.lamp.get(c.id) || 0 : 0;
      const lit = lamp === 1 || (lamp === 2 && Math.floor(H.time.real * 2) % 2 === 0);
      ctx.lineWidth = Math.max(2, 0.004 * sx);
      ctx.strokeStyle = lit ? '#' + (LAMP[c.lampCol || c.col] || LAMP.white).toString(16).padStart(6, '0') : '#9aa3aa';
      ctx.beginPath(); ctx.arc(cx, cy, 0.036 * sx, 0, Math.PI * 2); ctx.stroke();
      if (c.kind !== 'button') {
        const vals = c.kind === 'selector' ? c.values : c.values || ['OFF', 'ON'];
        const d = detent(c);
        vals.forEach((v, i) => {
          const a = c.angles ? c.angles[i] : 0;
          const rx = cx - Math.sin(a) * 0.056 * sx, ry = cy - Math.cos(a) * 0.05 * sy;
          ctx.fillStyle = i === d ? (on ? '#d4570d' : S.ink) : S.dim;
          ctx.font = `${i === d ? 700 : 500} ${Math.round((vals.length > 4 ? 0.0105 : 0.012) * sy)}px ${S.mono}`;
          ctx.fillText(v, rx, ry);
        });
      }
    });
    // Note: RC17-shots2-2: a station with a short `foot` text or a supply cue sets its footer as large as the plate width allows (FOOT_MIN..FOOT_CAP m); the cue replaces the label while it applies.
    const FOOT_MIN = 0.011, FOOT_CAP = 0.02, cue = (q) => (q.cue ? safe(q.cue, null) : null), cueNow = cue(st);
    const footTxt = (cueNow ? cueNow.text : st.foot || st.label).toUpperCase(), big = !!(cueNow || st.foot);
    const fsz = big ? Math.max(FOOT_MIN, Math.min(FOOT_CAP, (0.94 * (w / sx)) / (footTxt.length * 0.6))) : FOOT_MIN;
    ctx.fillStyle = cueNow ? cueNow.ink : S.dim; ctx.font = `${cueNow ? 700 : 500} ${Math.round(fsz * sy)}px ${S.mono}`; ctx.textAlign = cueNow ? 'center' : 'left';
    ctx.fillText(footTxt, cueNow ? w / 2 : 0.012 * sx, h - 0.012 * sy);
    // Note: G4 strip: the worst non-ready control with its full status text, right-aligned; dropped when it would overlap the station label.
    let worst = null;
    if (on && !cueNow) for (const c of st.controls) { const q = view.stat.get(c.id); if (q && q.state !== 'ready' && q.state !== 'accepted' && (!worst || RANK[q.state] > RANK[worst.q.state])) worst = { c, q }; }
    if (worst) {
      const txt = (worst.c.legend.split('|')[1] || worst.c.legend.split('|')[0]) + ': ' + worst.q.text;
      const lw = ctx.measureText(footTxt).width;
      ctx.font = `500 ${Math.round(FOOT_MIN * sy)}px ${S.mono}`;
      ctx.textAlign = 'right'; ctx.fillStyle = STATUS_INK[worst.q.state];
      if (lw + ctx.measureText(txt.toUpperCase()).width + 0.04 * sx < w) ctx.fillText(txt.toUpperCase(), w - 0.012 * sx, h - 0.012 * sy);
      ctx.textAlign = 'left';
    }
  }

  // ------------------------------------------------------------ view state (lamps sampled at 4 Hz real time; plates redraw on change)
  const view = { lamp: new Map(), stat: new Map(), next: 0 };
  const STATUS_WORD = { accepted: 'ACCEPTED', busy: 'BUSY', blocked: 'BLOCKED', failed: 'FAILED', completed: 'DONE' };
  const STATUS_INK = { accepted: '#5d656c', busy: '#d4570d', blocked: '#b3261e', failed: '#b3261e', completed: '#2e6b3a' };
  function sampleLamps(force) {
    const t = nowReal();
    if (!force && t < view.next) return;
    view.next = t + 0.25;
    const eye = H.player && H.player.pos;
    for (const st of STATIONS) {
      if (!st.pos) continue;
      if (!force && eye && v3.distSq(eye, st.pos) > 30 * 30) continue;
      let changed = false;
      for (const c of st.controls) {
        const l = lampOf(c);
        if (view.lamp.get(c.id) !== l) { view.lamp.set(c.id, l); changed = true; }
        // Note: the status text is part of the plate; a changed word or time redraws it.
        if (c.foreign || c.missing) continue;
        const q = statusOf(c), o = view.stat.get(c.id);
        if (!o || o.text !== q.text || o.state !== q.state) { view.stat.set(c.id, q); changed = true; }
      }
      // Note: a changed footer cue (supply lost or back) redraws the plate too.
      const cu = st.cue ? safe(st.cue, null) : null, ck = cu ? cu.text : '';
      if (st.cueKey !== ck) { st.cueKey = ck; changed = true; }
      if (changed && st.panel) st.panel.lastDraw = -1e9;
    }
  }

  // ------------------------------------------------------------ interaction (E on the control the view points at, ≤ 1.5 m)
  // Note: priority 8: a control is a small deliberate aim target, so it wins over nearby pick-ups and the console screen.
  const offer = { prompt: '', priority: 8 };
  let pick = null;
  // Note: V-054: radius (m) of the aimed-control ring; the plate model matrix of the aimed control, or null when nothing is aimed in render zone z.
  const AIM_RING = 0.046;
  function aimRingModel(z, out) {
    if (!pick || !pick.c.local || zoneCode(pick.st.pz) !== z) return null;
    return m4.multiply(out, pick.st.M, m4.fromTranslation(m4.create(), pick.c.local));
  }
  const tmp = [0, 0, 0];
  function interactTest(eye, look) {
    pick = null;
    let best = -1;
    for (const st of STATIONS) {
      // Note: wide switchboards are walked along, so the reach test widens with the cabinet.
      if (!st.pos || !reachDist(eye, st)) continue;
      for (const c of st.controls) {
        if (!c.pos || c.foreign || c.missing) continue;
        v3.sub(tmp, c.pos, eye);
        const d = Math.hypot(tmp[0], tmp[1], tmp[2]);
        if (d > 1.5 || d < 0.15) continue;
        // Note: operated from the front only.
        if (!reachSide(eye, st, c.pos)) continue;
        const cs = v3.dot(tmp, look) / d;
        // Note: a 5 cm aim radius around the control at arm's length; the best-aligned control wins.
        if (cs < Math.cos(Math.atan2(0.05, d)) || cs <= best) continue;
        best = cs; pick = { c, st, side: sideOf(c, st, eye, look) };
      }
    }
    if (!pick) return null;
    const c = pick.c;
    // Note: G19.5: the Q chip rides on the offer as a generic alt field; the tablet model derives its wording from the control record.
    offer.alt = H.ops.tablet && H.ops.tablet.altOffer ? H.ops.tablet.altOffer(c.id) : null;
    const lg = c.legend.replace('|', ' · ');
    if (c.kind === 'button') offer.prompt = c.guard && !(guardUntil.get(c.id) > nowReal()) ? 'Lift cover · ' + lg : 'Press ' + lg;
    else if (c.kind === 'switch' || c.kind === 'key') offer.prompt = (c.kind === 'key' ? 'Turn key · ' : 'Switch · ') + lg + ' → ' + c.values[detent(c) === 1 ? 0 : 1];
    else {
      const i = detent(c), j = pick.side < 0 ? Math.max(0, i - 1) : Math.min(c.values.length - 1, i + 1);
      offer.prompt = j === i ? lg + ' · ' + c.values[i] : 'Turn ' + lg + ' → ' + c.values[j];
    }
    return offer;
  }
  // Note: aim left of a selector knob turns it anticlockwise, right of it clockwise (station width axis).
  function sideOf(c, st, eye, look) {
    if (c.kind !== 'selector') return 1;
    const zAxis = [st.M[8], st.M[9], st.M[10]];
    v3.sub(tmp, c.pos, eye);
    const d = Math.hypot(tmp[0], tmp[1], tmp[2]);
    const hit = v3.addScaled([0, 0, 0], eye, look, d);
    const off = v3.dot(v3.sub([0, 0, 0], hit, c.pos), zAxis);
    // Note: station +z points to the operator's left when facing the plate.
    return off > 0 ? -1 : 1;
  }
  function activate() {
    if (!pick) return;
    const c = pick.c;
    let r;
    if (c.kind === 'selector') r = operate(c.id, pick.side < 0 ? 'prev' : 'next', { by: 'player' });
    else if (c.kind === 'button' && c.guard && !(guardUntil.get(c.id) > nowReal())) r = operate(c.id, 'lift', { by: 'player' });
    else r = operate(c.id, undefined, { by: 'player', hold: c.kind === 'button' });
    if (H.audio && H.audio.click) safe(() => H.audio.click(c.pos), null);
    H.events.emit('ops-control', { id: c.id, kind: c.kind, event: r && r.event, status: r && r.status, position: posOf(c) });
    sampleLamps(true);
  }

  H.addModule({
    name: 'ops-controls',
    order: 99.8,
    label: 'Wiring the control panels',
    init() {
      let n = 0;
      // Note: HAZ fire/spill stations may add their colliders after this init, so their footprints are reserved here (0.26 m deep, 0.46 m wide, per 91).
      for (const f of safe(() => OPS.stations.list(), []) || []) {
        const fr = Array.isArray(f.pos) ? anchorFrame({ anchor: f.id }) : null;
        if (fr) placedBoxes.push({ s: fr.s, y: fr.y, n: fr.n, w: [-fr.n[1], fr.n[0]], hw: 0.5, hd: 0.32, base: fr.base, haz: true });
      }
      // Note: call points first: each is tied to its zone's fire station spot, the switchboards then fill the switchgear hall around it.
      const order = STATIONS.filter((st) => st.style === 'callpoint').concat(STATIONS.filter((st) => st.style !== 'callpoint'));
      try { for (const st of order) if (st.fixed ? placeFixed(st) : placeStation(st)) n++; buildMeshes(); } catch (e) { H.error('ops-controls placement', e); }
      H.status && (H.status.opsControls = { stations: n, of: STATIONS.length });
      sampleLamps(true);
      if (H.interact) H.interact.add({ id: 'ops-controls', test: interactTest, activate });
    },
    update() {
      if (platesPending.length) flushPlates(false);
      const t = nowReal();
      for (const [id, until] of heldUntil) if (t >= until) { heldUntil.delete(id); safe(() => OPS.controls.release(id, { control: id, by: 'player' }), null); }
      // Note: small moving parts are drawn only within 40 m of the camera (one draw each; the static cabinets keep their own LOD distance).
      const cam = (H.camera && H.camera.pos) || (H.player && H.player.pos);
      if (cam) for (const st of STATIONS) if (st.pos) st.near = v3.distSq(cam, st.pos) < 1600;
      sampleLamps(false);
    },
  });
})();
} catch (e) { __halcyonFileError("95-ops-controls.js", e); } }
