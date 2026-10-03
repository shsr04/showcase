'use strict';
/* ==== 90-ops-cw.js ==== */
window.__halcyonFile = "90-ops-cw.js";
{ try {
// Note: OPS-CW: minimal diegetic caution and warning system (ISS classes Emergency / Warning / Caution; advisories stay on terminals). C12: the hardware (sensor loop with limit comparators, lamps, tones, battery) is native; thresholds, classes, inhibits, latching and acknowledge are the installed programs cw_limits, cw_annunciation and cw_acknowledge.
(() => {
  if (!H.ops) { H.error('90-ops-cw: H.ops core missing'); return; }
  const O = H.ops;
  const ID = 'cw.system';
  const RANK = { emergency: 3, warning: 2, caution: 1 };
  // Note: the complete alarm list; anything else is an advisory (terminal diagnostics only).
  const DEF = {
    FIRE: { cls: 'emergency', label: 'FIRE', text: 'fire detector alarm (smoke, CO, flame or manual) in a compartment' },
    DPDT: { cls: 'emergency', label: 'ΔP/Δt', text: 'rapid depressurisation' },
    ATM: { cls: 'emergency', label: 'ATM', text: 'atmosphere not breathable (O2, CO2, CO, NH3)' },
    RAD_STORM: { cls: 'warning', label: 'RADIATION STORM', text: 'solar particle event detected' },
    RAD_DOSE: { cls: 'warning', label: 'DOSE RATE', text: 'dose rate above limit in the occupied compartment' },
    PWR_CRIT: { cls: 'warning', label: 'POWER CRITICAL', text: 'storage low with generation below load' },
    LSS_LOST: { cls: 'warning', label: 'LIFE SUPPORT LOST', text: 'primary and backup air revitalisation offline' },
    IMPACT: { cls: 'caution', label: 'HULL IMPACT', text: 'impact registered by the hull acoustic network' },
    AUTO_FAIL: { cls: 'caution', label: 'AUTOMATION FAILED', text: 'automatic restoration or normal-controller run failed' },
    TRIP: { cls: 'caution', label: 'PROTECTIVE TRIP', text: 'breaker trip or equipment protective trip (software high temperature, jam, emergency stop)' },
    SENSOR: { cls: 'caution', label: 'C&W SENSOR LOST', text: 'a sensor feeding C&W stopped reporting' },
  };
  const CODES = Object.keys(DEF);
  // Note: baseline thresholds of the installed cw_limits program (CW-SYSTEM §3); the loop holds no limits of its own until the program loads them.
  const DEFAULTS = { dpdt_limit: 0.3, ppo2_low: 16, ppo2_high: 30, co2_high: 1.0, co_high: 55, nh3_high: 30, dose_rate_limit: 100, soc_low: 20 };
  // Note: the loop's limit table (CW_LOOP settings): comparator setpoints and clear points; null = not loaded, that comparison is not made.
  const LIMITS = ['dpdt_limit', 'dpdt_hold', 'ppo2_low', 'ppo2_low_clear', 'ppo2_high', 'ppo2_high_clear', 'co2_high', 'co2_clear', 'co_high', 'co_clear', 'nh3_high', 'nh3_clear', 'dose_rate_limit', 'dose_rate_clear', 'soc_low', 'soc_clear', 'storm_quiet_hold', 'lss_lost_delay'];
  const blankLim = () => Object.fromEntries(LIMITS.map((k) => [k, null]));
  // Note: an unannunciated event report (impact, failed run) is held by the loop's event buffer for 5 min.
  const EVENT_HOLD_S = 300;
  const BAT_HOLD_S = 24 * 3600, BAT_RECHARGE_S = 12 * 3600, CHARGER_KW = 0.6;
  const HIST_MAX = 200;

  const fresh = () => ({ alarms: [], hist: [], seq: 0, chime: 0, bat: 1, onBattery: false, lim: blankLim(), chan: {}, postLost: {}, dp: {}, atm: {}, n: 0, storm: null, lssOff: null, lowBat: false, lost: {}, inh: {} });
  let S = fresh();
  let charger = null;
  let acc = 0;

  // ------------------------------------------------------------ helpers
  const now = () => O.clock.t;
  const num = (s) => {
    if (!s || s.quality !== 'good' || s.v === null || s.v === undefined) return null;
    const v = typeof s.v === 'object' && 'v' in s.v ? s.v.v : s.v;
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  function readDev(id, field) {
    const e = O.equip.get(id);
    if (!e || !e.impl || !e.impl.read) return null;
    try { return e.impl.read(field, { host: ID, local: true }); } catch (err) { return null; }
  }
  // Note: equipment declaring a `tripped` obs (found through the catalogue, memoised on the equipment count).
  let tripList = null, tripN = -1;
  function trippers() {
    const all = O.equip.list(), n = all.length;
    if (tripList && tripN === n) return tripList;
    tripN = n;
    tripList = all.filter((e) => !e.control && (e.interfaces || []).some((i) => { const m = O.catalog.member(i.code, i.version, 'tripped'); return !!m && m.kind === 'obs'; })).map((e) => e.id);
    return tripList;
  }
  function tripTitle(id) {
    const e = O.equip.get(id), ifc = e && (e.interfaces || []).find((i) => { const m = O.catalog.member(i.code, i.version, 'tripped'); return !!m && m.kind === 'obs'; });
    const m = ifc ? O.catalog.member(ifc.code, ifc.version, 'tripped') : null;
    return String((m && m.tripTitle) || 'PROTECTIVE TRIP') + ' · ' + String((e && e.label) || id).toUpperCase();
  }
  const good = (s) => !!s && s.quality === 'good';
  function comps() { if (compList) return compList; try { const l = (O.atmo && O.atmo.compartments ? O.atmo.compartments() : []).filter((c) => !/^atm\.lock\./.test(c)); if (l.length) compList = l; return l; } catch (e) { return []; } }
  // Note: short uppercase place names for the one-line annunciator text.
  // Note: FINAL-INT: place names are fixed per compartment id once the plant labels exist, so each is derived once.
  const whereMemo = new Map();
  function whereComp(cid) {
    let w = whereMemo.get(cid);
    if (w === undefined) { w = whereCompRaw(cid); if (!/^atm\.(room|pipeway)\./.test(cid) || (O.plant && O.plant.COMPS && O.plant.COMPS.some((x) => x.id === cid && x.label))) whereMemo.set(cid, w); }
    return w;
  }
  function whereCompRaw(cid) {
    let m = /^atm\.ring\.s(\d)$/.exec(cid); if (m) return 'SECTOR ' + m[1];
    m = /^atm\.lobby_([a-f])$/.exec(cid); if (m) return 'SPOKE ' + m[1].toUpperCase() + ' LOBBY';
    m = /^atm\.spoke_([a-f])$/.exec(cid); if (m) return 'SPOKE ' + m[1].toUpperCase();
    if (cid === 'atm.garden') return 'HUB GARDEN';
    if (cid === 'atm.home_core') return 'HAVEN A · HOME CORE';
    if (cid === 'atm.spindle') return 'SPINDLE';
    // Note: HAZ-FX: fire-zone rooms and pipeways by their plant labels (e.g. MACHINE HALL 1).
    if (/^atm\.(room|pipeway)\./.test(cid) && O.plant && O.plant.COMPS) { const c = O.plant.COMPS.find((x) => x.id === cid); if (c && c.label) return String(c.label).toUpperCase(); }
    return String(cid).replace(/^atm\./, '').toUpperCase();
  }
  function whereEquip(id) {
    const e = O.equip.get(id);
    if (!e) return String(id).toUpperCase();
    const L = e.location || {};
    if (L.room) return String(L.room).toUpperCase();
    if (L.sector !== undefined && L.sector !== null) return L.sector === 'garden' ? 'HUB GARDEN' : 'SECTOR ' + (L.sector + 1);
    return String(e.label || id).toUpperCase();
  }
  function hist(what, a, extra) {
    S.hist.push(Object.assign({ t: now(), what, id: a ? a.id : null, cls: a ? a.cls : null, code: a ? a.code : null, title: a ? a.title : null, where: a ? a.where : null }, extra || {}));
    if (S.hist.length > HIST_MAX) S.hist.splice(0, S.hist.length - HIST_MAX);
  }
  const emit = (alarm, change) => H.events.emit('ops-cw', { alarm, change });

  // ------------------------------------------------------------ supply: charger on bus s1 plus a finite backup battery
  function supplied() { try { return charger ? !!charger.powered() : true; } catch (e) { return false; } }
  function alive() { return supplied() || S.bat > 0; }
  function powerTick(dt) {
    const mains = supplied();
    if (mains) S.bat = Math.min(1, S.bat + dt / BAT_RECHARGE_S);
    else S.bat = Math.max(0, S.bat - dt / BAT_HOLD_S);
    if (!mains && !S.onBattery) { S.onBattery = true; O.diag.raise({ code: 'E-CW-0902', device: ID, detail: 'charger supply lost; running on backup battery ' + Math.round(S.bat * 100) + ' %' }); }
    if (mains && S.onBattery) S.onBattery = false;
    if (!mains && S.bat < 0.1 && !S.lowBat) { S.lowBat = true; O.diag.raise({ code: 'E-CW-0903', device: ID, detail: 'backup battery ' + Math.round(S.bat * 100) + ' %' }); }
    if (S.bat > 0.2) S.lowBat = false;
  }

  // ------------------------------------------------------------ condition evaluation (1 s, record phase)
  const find = (id) => S.alarms.find((a) => a.id === id) || null;
  // Note: comparator hysteresis: a channel already in condition uses its clear point.
  const has = (id) => { const c = S.chan[id]; return !!(c && !c.momentary); };
  const lim = (k) => { const v = S.lim[k]; return typeof v === 'number' && Number.isFinite(v) ? v : null; };
  // Note: returns Map id → {code, title, where, comp?, src, value?}; alarms of a source whose sensor stopped are kept as they were (unknown is not clear).
  function evaluate() {
    const cur = new Map();
    const t = now();
    const put = (id, code, o) => cur.set(id, Object.assign({ code }, o));
    const keepFrom = (src) => { for (const id in S.chan) { const a = S.chan[id]; if (a.src === src && !a.momentary && a.code !== 'SENSOR') cur.set(id, { code: a.code, title: a.title, where: a.where, comp: a.comp, src: a.src, value: a.value, t: a.t, kept: true }); } };
    const lost = (src, where) => { put('SENSOR:' + src, 'SENSOR', { title: 'C&W SENSOR LOST · ' + src, where, src }); keepFrom(src); };
    // Note: compartment sensor posts: pressure trend (ΔP/Δt) and composition (ATM).
    const CL = comps();
    for (let ci = 0; ci < CL.length; ci++) {
      const cid = CL[ci];
      const where = whereComp(cid);
      // Note: FINAL-INT: each post's pressure is scanned every 5 s (staggered), the ΔP/Δt sample interval; loss of a post is seen at its next scan.
      const pl = S.postLost || (S.postLost = {});
      if ((ci + S.n) % 5 === 0 || (!(cid in S.dp) && !pl[cid])) {
        const sP = readDev(cid, 'pressure');
        if (!good(sP)) { pl[cid] = 1; delete S.dp[cid]; delete S.atm[cid]; }
        else {
          delete pl[cid];
          const P = num(sP);
          const d0 = S.dp[cid] || (S.dp[cid] = { P, t, rate: 0, hold: -1e9 });
          if (t - d0.t >= 5 - 1e-6) { const r = ((P - d0.P) / (t - d0.t)) * 60; d0.rate += (r - d0.rate) * 0.5; d0.P = P; d0.t = t; }
        }
      }
      if (pl[cid] || !S.dp[cid]) { lost(cid, where); continue; }
      const d = S.dp[cid];
      const dl = lim('dpdt_limit'), dh = lim('dpdt_hold');
      if (dl !== null && d.rate < -dl) d.hold = t;
      if (dl !== null && t - d.hold < (dh === null ? 0 : dh)) put('DPDT:' + cid, 'DPDT', { title: 'ΔP/Δt ' + d.rate.toFixed(2) + ' kPa/min', where, comp: cid, src: cid, value: d.rate });
      // Note: composition is sampled every 6 s per post (staggered); a slow quantity, and it keeps the C&W tick cheap.
      const id = 'ATM:' + cid;
      if ((ci + S.n) % 6 === 3 || !(cid in S.atm)) {
        const o2 = num(readDev(cid, 'ppo2')), co2 = num(readDev(cid, 'co2'));
        // Note: HAZ-FX: CO and NH3 cells are sampled every 12 s per post (every other composition sample); the last values are kept in between.
        const tc = S.tox || (S.tox = {});
        if ((ci + S.n) % 12 === 3 || !(cid in tc)) tc[cid] = [num(readDev(cid, 'co')), num(readDev(cid, 'nh3'))];
        const [co, nh3] = tc[cid];
        const on = has(id), bad = [];
        // Note: comparator: below (or above) the setpoint, or still beyond the clear point while in condition.
        const below = (x, k, kc) => { const a = lim(k), c = lim(kc); return x !== null && a !== null && (on && c !== null ? x < c : x < a); };
        const above = (x, k, kc) => { const a = lim(k), c = lim(kc); return x !== null && a !== null && (on && c !== null ? x > c : x > a); };
        if (below(o2, 'ppo2_low', 'ppo2_low_clear')) bad.push('ppO2 ' + o2.toFixed(1) + ' kPa LOW');
        if (above(o2, 'ppo2_high', 'ppo2_high_clear')) bad.push('ppO2 ' + o2.toFixed(1) + ' kPa HIGH');
        if (above(co2, 'co2_high', 'co2_clear')) bad.push('ppCO2 ' + co2.toFixed(2) + ' kPa');
        // Note: HAZ-FX: trace contaminants from the post's CO and NH3 cells.
        if (above(co, 'co_high', 'co_clear')) bad.push('CO ' + Math.round(co) + ' ppm');
        if (above(nh3, 'nh3_high', 'nh3_clear')) bad.push('NH3 ' + Math.round(nh3) + ' ppm');
        S.atm[cid] = bad.length ? 'ATM · ' + bad.join(' · ') : null;
      }
      if (S.atm[cid]) put(id, 'ATM', { title: S.atm[cid], where, comp: cid, src: cid });
    }
    S.n++;
    fireEval(put, lost, keepFrom);
    // Note: radiation storm: only after the solar monitor has registered it; it stays until the monitor reads quiet again.
    const solar = readDev('env.solar_monitor', 'status');
    if (O.equip.get('env.solar_monitor') && !good(solar)) lost('env.solar_monitor', 'SPINDLE · SOLAR MONITOR');
    if (S.storm) {
      const qh = lim('storm_quiet_hold');
      const quiet = good(solar) && solar.v === 'quiet' && t - S.storm.t > (qh === null ? 60 : qh);
      if (quiet) S.storm = null;
      else put('RAD_STORM', 'RAD_STORM', { title: 'RADIATION STORM · SHELTER HAVEN A · ' + S.storm.text, where: 'SHIP-WIDE', src: 'env.solar_monitor', value: S.storm.est });
    }
    // Note: dose rate in the occupied compartment from its nearest area monitor.
    const occ = occupied();
    const mon = occ ? monitorFor(occ) : null;
    if (mon) {
      const sD = readDev(mon, 'dose_rate');
      if (!good(sD) && !(sD && sD.quality === 'suspect')) lost(mon, whereComp(occ));
      else {
        const dr = sD.v && typeof sD.v === 'object' ? sD.v.v : sD.v;
        const id = 'RAD_DOSE:' + occ;
        const dl = lim('dose_rate_limit'), dc = lim('dose_rate_clear');
        if (Number.isFinite(dr) && dl !== null && (has(id) && dc !== null ? dr > dc : dr > dl)) put(id, 'RAD_DOSE', { title: 'DOSE RATE ' + Math.round(dr) + ' µSv/h' + (sD.quality === 'suspect' ? ' (DETECTOR SATURATED)' : ''), where: whereComp(occ), comp: occ, src: mon, value: dr });
      }
    }
    for (const m of radMonitors()) if (m !== mon && O.equip.get(m) && !O.equip.alive(m)) lost(m, whereEquip(m));
    // Note: critical power from the power management telemetry.
    if (O.power && O.power.summary) {
      let p = null;
      try { p = O.power.summary(); } catch (e) { p = null; }
      if (p && Number.isFinite(p.socPct)) {
        const gen = (p.pvMW || 0) + (p.fuelCellMW || 0), load = p.loadMW || 0;
        const on = has('PWR_CRIT'), sl = lim('soc_low'), sc = lim('soc_clear');
        const low = sl !== null && (on && sc !== null ? p.socPct < sc : p.socPct < sl);
        if (low && gen < load) put('PWR_CRIT', 'PWR_CRIT', { title: 'POWER CRITICAL · STORAGE ' + Math.round(p.socPct) + ' % · GENERATION ' + gen.toFixed(1) + ' MW < LOAD ' + load.toFixed(1) + ' MW', where: 'SHIP-WIDE', src: 'ctl.power', value: p.socPct });
      }
    }
    // Note: life support lost when neither air revitalisation unit reports processing.
    const units = ['lss.eclss_a', 'lss.eclss_b'].filter((u) => O.equip.get(u));
    if (units.length === 2) {
      const proc = units.map((u) => { const s = readDev(u, 'processing'); return good(s) && s.v === true; });
      // Note: C12-FLIGHT: the channel needs both units off for lss_lost_delay (unit switchover and start-up gaps are not a loss); unloaded = no delay.
      const off = !proc[0] && !proc[1];
      if (!off) S.lssOff = null;
      else if (!Number.isFinite(S.lssOff)) S.lssOff = t;
      const ld = lim('lss_lost_delay');
      if (off && (has('LSS_LOST') || t - S.lssOff >= (ld === null ? 0 : ld) - 1e-6)) put('LSS_LOST', 'LSS_LOST', { title: 'LIFE SUPPORT LOST · ECLSS-A AND ECLSS-B NOT PROCESSING', where: 'SHIP-WIDE', src: 'lss.eclss_a' });
    }
    // Note: protective trips: breaker trip units and the thermal controllers' software high-temperature trips.
    const P = O.plant && O.plant.S;
    if (P && P.breakers) {
      for (const bid in P.breakers) {
        const b = P.breakers[bid];
        if (b && b.state === 'tripped') put('TRIP:' + bid, 'TRIP', { title: 'BREAKER TRIP · ' + bid, where: whereEquip(bid), src: bid });
      }
    }
    // Note: G15.6: every equipment whose interface declares a boolean obs `tripped` annunciates TRIP while it reads true; the title is the member's tripTitle plus the equipment label.
    for (const id of trippers()) {
      const s = readDev(id, 'tripped');
      if (good(s) && s.v === true) put('TRIP:' + id, 'TRIP', { title: tripTitle(id), where: whereEquip(id), src: id });
    }
    for (const s of ['env.hull_monitor']) if (O.equip.get(s) && !O.equip.alive(s)) lost(s, whereEquip(s));
    return cur;
  }
  // Note: HAZ-FX: FIRE from the fire detection panel's detectors (read over the panel loop, own battery); an NH3-cell alarm is toxic atmosphere (ATM), not fire.
  const PANEL = 'fire.panel';
  let detList = null;
  function detectors() { if (detList && detList.length) return detList; detList = O.equip.list((e) => /^fire\.det\./.test(e.id)).map((e) => e.id); return detList; }
  const KIND_TEXT = { smoke: 'SMOKE', co: 'CO', nh3: 'NH3', manual: 'MANUAL TRIGGER', flame: 'FLAME', heat: 'HEAT' };
  function fireEval(put, lost, keepFrom) {
    const dets = detectors();
    if (!dets.length) return;
    if (O.equip.get(PANEL) && !O.equip.alive(PANEL)) {
      // Note: a dead panel is one lost source; every detector alarm it had raised stays lit (unknown is not clear).
      put('SENSOR:' + PANEL, 'SENSOR', { title: 'C&W SENSOR LOST · ' + PANEL + ' (FIRE DETECTION)', where: whereEquip(PANEL), src: PANEL });
      for (const d of dets) keepFrom(d);
      return;
    }
    const F = O.fire, info = new Map();
    try { for (const x of F && F.detections ? F.detections() : []) info.set(x.detector, x); } catch (e) { /* Note: panel detail unavailable; the full sweep still reads every head. */ }
    // Note: every head is read over the loop each 5 s (sensor lost); in between only the heads the panel reports in alarm (keeps the C&W tick cheap).
    const full = S.n % 5 === 0;
    if (!full) for (const id in S.chan) { const a = S.chan[id]; if (a.code === 'SENSOR' && /^fire\.det\./.test(a.src || '')) lost(a.src, a.where); }
    for (const d of full ? dets : [...info.keys()]) {
      if (!full && S.lost[d]) continue;
      const st = readDev(d, 'state');
      if (!good(st)) { lost(d, whereEquip(d)); continue; }
      if (st.v === 'normal' || st.v === false) continue;
      const x = info.get(d) || {};
      const cid = x.compartment || null, kind = x.kind || 'smoke', conf = st.v === 'confirmed' || !!x.confirmed;
      const where = cid ? whereComp(cid) : whereEquip(d);
      const t = Number.isFinite(x.t) ? x.t : undefined;
      if (kind === 'nh3') put('ATM:NH3:' + d, 'ATM', { title: 'ATM · NH3 DETECTED · ' + d, where, comp: cid, src: d, t, value: x.level });
      else put('FIRE:' + d, 'FIRE', { title: 'FIRE · ' + (KIND_TEXT[kind] || String(kind).toUpperCase()) + ' · ' + d + (conf ? ' · CONFIRMED' : ''), where, comp: cid, src: d, t, value: x.level });
    }
  }
  function occupied() {
    try { const p = H.player && H.player.pos ? H.player.pos : null; return O.atmo && O.atmo.compartmentAt ? O.atmo.compartmentAt(p) : null; } catch (e) { return null; }
  }
  let radList = null, compList = null;
  // Note: static lists, built once after every owner has registered.
  function radMonitors() { return radList || (radList = O.equip.list((e) => /^rad\.mon\./.test(e.id) && e.id !== 'rad.mon.hull').map((e) => e.id)); }
  function monitorFor(cid) {
    if (cid === 'atm.home_core') return 'rad.mon.core';
    if (cid === 'atm.garden' || cid === 'atm.spindle') return 'rad.mon.garden';
    const C = O.plant && O.plant.COMPS ? O.plant.COMPS.find((c) => c.id === cid) : null;
    const sec = C ? C.sector : null;
    return Number.isInteger(sec) ? 'rad.mon.s' + (sec + 1) : null;
  }

  // ------------------------------------------------------------ loop channels (hardware): conditions and held event reports
  // Note: S.chan id → {code, title, where, comp, src, value, t, momentary}; a channel is in condition while the comparator or status line says so; event reports are momentary and wait in the buffer until annunciated.
  function track(cur) {
    const t = now();
    for (const [id, c] of cur) {
      const ch = S.chan[id];
      if (!ch) {
        S.chan[id] = { code: c.code, title: c.title, where: c.where || '', comp: c.comp || null, src: c.src || null, value: c.value === undefined ? null : c.value, t: c.t === undefined ? t : c.t, momentary: false };
        if (c.code === 'SENSOR' && !S.lost[c.src]) { S.lost[c.src] = 1; O.diag.raise({ code: 'E-CW-0901', device: 'cw.loop', detail: c.src + ' (' + (c.where || '') + ') stopped reporting to C&W' }); }
      } else { ch.title = c.title; if (c.value !== undefined) ch.value = c.value; if (c.comp && !ch.comp) ch.comp = c.comp; }
    }
    for (const id of Object.keys(S.chan)) {
      const ch = S.chan[id];
      if (ch.momentary) { if (t - ch.t > EVENT_HOLD_S && !find(id)) delete S.chan[id]; continue; }
      if (!cur.has(id)) { delete S.chan[id]; if (ch.code === 'SENSOR') delete S.lost[ch.src]; }
    }
    // Note: lamp drivers follow their channel: title/value while lit, condition flag for latching.
    for (const a of S.alarms) {
      if (a.momentary) continue;
      const ch = S.chan[a.id];
      if (ch) { a.cond = true; a.tLast = t; a.title = ch.title; a.value = ch.value; if (ch.comp && !a.comp) a.comp = ch.comp; }
      else if (a.cond) { a.cond = false; hist('normal', a); emit(a, 'normal'); }
    }
  }
  function report(q) {
    if (!alive() || S.chan[q.id] || find(q.id)) return;
    S.chan[q.id] = { code: q.code, title: q.title, where: q.where || '', comp: null, src: q.src || null, value: null, t: q.t === undefined ? now() : q.t, momentary: true };
  }
  // Note: channels (in condition or held event reports) without a lit lamp: what cw_annunciation reads as pending.
  function pendingList(code) { const out = []; for (const id in S.chan) { const ch = S.chan[id]; if ((!code || ch.code === code) && !find(id)) out.push(id); } return out; }

  // ------------------------------------------------------------ annunciator hardware (lamps, strip, tones)
  // Note: CW_ANN.annunciate lights every pending channel of one code in the given class (flashing, tone or chime); lit lamps of that code in a lower class escalate.
  function annunciate(code, cls, by) {
    let n = 0;
    for (const id of pendingList(code)) {
      const ch = S.chan[id];
      const a = { id, code, cls, title: ch.title, where: ch.where || '', comp: ch.comp || null, src: ch.src || null, value: ch.value, t: ch.t, tLast: now(), acked: false, ackT: null, ackBy: null, cond: !ch.momentary, momentary: !!ch.momentary, by: by || null };
      S.alarms.push(a);
      if (ch.momentary) delete S.chan[id];
      if (a.cls === 'caution') S.chime++;
      hist('raise', a, { src: a.src });
      emit(a, 'raise');
      n++;
    }
    for (const a of S.alarms) if (a.code === code && RANK[cls] > RANK[a.cls]) { a.cls = cls; a.acked = false; hist('escalate', a); emit(a, 'escalate'); n++; }
    return n;
  }
  // Note: lamps whose condition has cleared and that were acknowledged go dark (the latching step of cw_annunciation / cw_acknowledge).
  function clearAcknowledged(code) {
    let n = 0;
    for (let i = S.alarms.length - 1; i >= 0; i--) {
      const a = S.alarms[i];
      if (a.cond || !a.acked || (code && a.code !== code)) continue;
      S.alarms.splice(i, 1); hist('clear', a); emit(a, 'clear'); n++;
    }
    return n;
  }
  // Note: CW_ANN.extinguish darkens every lamp of a code at once, acknowledged or not (inhibit); the channels stay as they are.
  function extinguish(code, by) {
    let n = 0;
    for (let i = S.alarms.length - 1; i >= 0; i--) { const a = S.alarms[i]; if (a.code !== code) continue; S.alarms.splice(i, 1); hist('clear', a, { inhibited: true }); emit(a, 'clear'); n++; }
    if (n) O.diag.raise({ code: 'E-CW-0904', device: 'cw.annunciator', detail: code + ' alarm inhibited: ' + n + ' lamp(s) darkened' + (by ? ' by ' + by : '') });
    return n;
  }
  function onDiag(d) {
    if (!d || !d.code) return;
    if (d.code === 'E-EVT-0501') {
      const m = /ext\.ring\.s(\d)/.exec(d.detail || '');
      report({ id: 'IMPACT:' + d.id, code: 'IMPACT', title: 'HULL IMPACT' + (m ? ' · ext.ring.s' + m[1] : ''), where: m ? 'HULL · SECTOR ' + m[1] : 'HULL', src: d.device || 'env.hull_monitor', t: d.t });
    } else if (d.code === 'E-EVT-0510' || d.code === 'E-EVT-0511') {
      const m = /est\. (\d+) min/.exec(d.detail || '');
      const est = m ? +m[1] : null;
      const text = d.code === 'E-EVT-0510' ? 'X-RAY FLARE ' + O.clock.fmt(d.t).slice(-8, -3) + (est !== null ? ' · PROTONS EST. ' + est + ' MIN' : '') : 'PROTON FLUX > 10 PFU';
      if (!S.storm || d.code === 'E-EVT-0510') S.storm = { t: d.t, text, est, src: d.device };
      else S.storm.text = S.storm.text.indexOf('PROTON FLUX') >= 0 ? S.storm.text : S.storm.text + ' · PROTON FLUX > 10 PFU';
    }
  }
  // Note: failed-run reports from the host controllers (hardwired status); one report per automatic root run, named after the innermost failed run.
  function onLang(e) {
    if (!e || e.what !== 'run' || e.status !== 'failed' || !O.runs || !O.runs.get) return;
    const r = O.runs.get(e.id);
    if (!r || r.terminal) return;
    let root = r;
    const isCtl = (id) => !!(id && O.controls && typeof O.controls.get === 'function' && O.controls.get(id));
    // Note: §12: the root is followed through caller runs and through the events that started bindings, so one automatic incident gives one report.
    for (let hop = 0; hop < 8; hop++) {
      for (let i = 0; i < 8 && root.parent; i++) { const p = O.runs.get(root.parent); if (!p) break; root = p; }
      const og = root.origin || {};
      if (isCtl(og.source) || isCtl(og.control)) return;
      const evs = og.event && O.events && typeof O.events.chain === 'function' ? O.events.chain(og.event) : [];
      // Note: a chain started by a hand on a physical control is manual operation, not automation (its trace and control record show the failure).
      if (evs.some((e) => isCtl(e.source) || (e.origin && isCtl(e.origin.control)))) return;
      const up = evs.find((e) => e.origin && e.origin.run && e.origin.run !== root.id && O.runs.get(e.origin.run));
      if (!up) break;
      root = O.runs.get(up.origin.run);
    }
    if (root.terminal) return;
    const id = 'AUTO_FAIL:' + root.id;
    const code = r.diag && r.diag.code ? r.diag.code : null;
    const step = r.step !== null && r.step !== undefined ? ' AT STEP ' + String(r.step).padStart(3, '0') : '';
    report({ id, code: 'AUTO_FAIL', title: r.id + ' FAILED' + step + (code ? ' · ' + code : '') + ' · ' + r.name, where: r.host ? whereEquip(r.host) : 'CONTROLLER', src: r.host || null, t: now() });
  }
  function tick(dt) {
    powerTick(dt);
    if (!alive()) { acc = 0; return; }
    acc += dt;
    if (acc < 1) return;
    acc = 0;
    track(evaluate());
  }

  // ------------------------------------------------------------ public API (H.ops.cw)
  const clone = (a) => ({ id: a.id, cls: a.cls, code: a.code, title: a.title, where: a.where, src: a.src, t: a.t, acked: a.acked, cond: a.cond, comp: a.comp, ackT: a.ackT, ackBy: a.ackBy, by: a.by || null });
  const order = (a, b) => RANK[b.cls] - RANK[a.cls] || (a.acked === b.acked ? 0 : a.acked ? 1 : -1) || b.t - a.t;
  function active() { return alive() ? S.alarms.slice().sort(order).map(clone) : []; }
  // Note: annunciator acknowledge (tone off, lamps steady); ids = array | single id | 'all'; terminal (optional) must hold 'routine' authority and reach cw.system. Darkening cleared lamps is the installed programs' latching step.
  function acknowledge(ids, terminal) {
    if (!alive()) return { ok: false, n: 0, error: 'C&W system not responding' };
    if (terminal) {
      const tm = O.term.get(terminal);
      if (!tm || !O.term.can(terminal, 'routine')) return { ok: false, n: 0, error: 'terminal has no C&W acknowledge authority' };
      if (!O.net.reachable(tm.node, ID)) return { ok: false, n: 0, error: 'no path from ' + terminal + ' to ' + ID };
    }
    const want = ids === 'all' || ids === undefined ? null : new Set([].concat(ids));
    let n = 0;
    for (let i = S.alarms.length - 1; i >= 0; i--) {
      const a = S.alarms[i];
      if (a.acked || (want && !want.has(a.id))) continue;
      a.acked = true; a.ackT = now(); a.ackBy = terminal || null; n++;
      hist('ack', a, { terminal: terminal || null });
      emit(a, 'ack');
    }
    return { ok: true, n };
  }
  function level() {
    if (!alive()) return null;
    let best = null;
    for (const a of S.alarms) if (!best || RANK[a.cls] > RANK[best]) best = a.cls;
    return best;
  }
  // Note: tone feed for 80-audio: the highest unacknowledged emergency/warning class plus a counter that steps once per new caution.
  function annunciator() {
    if (!alive()) return { tone: null, chime: S.chime, alive: false };
    let tone = null;
    for (const a of S.alarms) if (!a.acked && (a.cls === 'emergency' || a.cls === 'warning') && (!tone || RANK[a.cls] > RANK[tone])) tone = a.cls;
    return { tone, chime: S.chime, alive: true };
  }
  const CLS_TEXT = { emergency: 'EMERGENCY', warning: 'WARNING', caution: 'CAUTION' };
  // Note: V-018: a location segment already named by the label as a whole word is dropped ("HULL IMPACT" + "HULL · SECTOR 4" reads "SECTOR 4"; a lone "HULL" vanishes).
  function whereTail(label, where) {
    const words = String(label).toUpperCase().split(/[^A-Z0-9]+/), segs = String(where).split(' · '), keep = segs.filter((g) => !words.includes(g.trim().toUpperCase()));
    return keep.join(' · ');
  }
  // Note: one line for panels and console strips, most severe first; flash = that class still has an unacknowledged alarm.
  function line() {
    const list = active();
    if (!list.length) return null;
    const a = list[0];
    const flash = list.some((x) => x.cls === a.cls && !x.acked);
    const label = DEF[a.code] ? DEF[a.code].label : a.code;
    const more = list.length - 1;
    return { cls: a.cls, flash, id: a.id, text: CLS_TEXT[a.cls] + ' · ' + label + (a.where && whereTail(label, a.where) ? ' · ' + whereTail(label, a.where) : ''), title: a.title, count: list.length, more, unacked: list.filter((x) => !x.acked).length };
  }
  // Note: true while an emergency is annunciated for either compartment a gate bounds (gate door lamps flash red).
  function gateEmergency(gi) {
    if (!alive() || !O.plant || !O.plant.BNDS) return false;
    const b = O.plant.BNDS.find((x) => x.gate === gi);
    if (!b) return false;
    return S.alarms.some((a) => a.cls === 'emergency' && a.comp && (a.comp === b.a || a.comp === b.b));
  }
  function history(n = 50) { return S.hist.slice(-n).map((h) => Object.assign({}, h)); }
  function status() { return { alive: alive(), supply: supplied() ? 'mains' : alive() ? 'battery' : 'none', battery: S.bat, limits: Object.assign({}, S.lim), channels: Object.keys(S.chan).length }; }

  // ------------------------------------------------------------ catalogue: CW_CTL (system), CW_LOOP (sensor loop), CW_ANN (annunciator)
  // Note: [type, unit, doc, limits]; a LIMITS entry is a comparator register loaded by the installed cw_limits program.
  const LIM_DECL = {
    dpdt_limit: ['NUM', 'kPa/min', 'ΔP/Δt: a compartment channel is in condition while its pressure falls faster than this rate.', [0.01, 100]],
    dpdt_hold: ['DURATION', 's', 'ΔP/Δt: the channel stays in condition this long after the last exceedance.', [0, 3600]],
    ppo2_low: ['PRESSURE', 'kPa', 'ATM: O2 partial pressure below this.', [0, 100]],
    ppo2_low_clear: ['PRESSURE', 'kPa', 'ATM: a low-O2 channel clears above this.', [0, 100]],
    ppo2_high: ['PRESSURE', 'kPa', 'ATM: O2 partial pressure above this.', [0, 200]],
    ppo2_high_clear: ['PRESSURE', 'kPa', 'ATM: a high-O2 channel clears below this.', [0, 200]],
    co2_high: ['PRESSURE', 'kPa', 'ATM: CO2 partial pressure above this.', [0, 20]],
    co2_clear: ['PRESSURE', 'kPa', 'ATM: a CO2 channel clears below this.', [0, 20]],
    co_high: ['NUM', 'ppm', 'ATM: carbon monoxide above this.', [1, 5000]],
    co_clear: ['NUM', 'ppm', 'ATM: a CO channel clears below this.', [0, 5000]],
    nh3_high: ['NUM', 'ppm', 'ATM: ammonia above this.', [1, 5000]],
    nh3_clear: ['NUM', 'ppm', 'ATM: an NH3 channel clears below this.', [0, 5000]],
    dose_rate_limit: ['DOSE_RATE', 'uSv/h', 'DOSE RATE: occupied compartment dose rate above this.', [1, 100000]],
    dose_rate_clear: ['DOSE_RATE', 'uSv/h', 'DOSE RATE: the channel clears below this.', [0, 100000]],
    soc_low: ['FRACTION', '%', 'POWER CRITICAL: storage below this while generation is below the load.', [0, 100]],
    soc_clear: ['FRACTION', '%', 'POWER CRITICAL: the channel clears above this.', [0, 100]],
    storm_quiet_hold: ['DURATION', 's', 'RADIATION STORM: the channel clears once the solar monitor has read quiet this long after the registration.', [0, 86400]],
    lss_lost_delay: ['DURATION', 's', 'LIFE SUPPORT LOST: both air revitalisation units must be off this long before the channel is in condition.', [0, 600]],
  };
  const codeLow = (c) => c.toLowerCase();
  function defineCatalogue() {
    const members = {
      active: { kind: 'obs', type: 'INT', doc: 'Alarms annunciated (all classes).' },
      unacknowledged: { kind: 'obs', type: 'INT', doc: 'Annunciated alarms not yet acknowledged.' },
      level: { kind: 'obs', type: 'ENUM', values: ['none', 'caution', 'warning', 'emergency'], doc: 'Most severe annunciated class.' },
      most_severe: { kind: 'obs', type: 'TEXT', doc: 'One-line text of the most severe alarm.' },
      supply: { kind: 'obs', type: 'ENUM', values: ['mains', 'battery', 'none'], doc: 'Present supply of the annunciator.' },
      battery: { kind: 'obs', type: 'FRACTION', unit: '%', doc: 'Backup battery state of charge (24 h hold-up when full).' },
      acknowledge: { kind: 'op', params: {}, result: 'OP<ACK>', cap: 'routine', doc: 'Acknowledge every annunciated alarm: silences its tone and steadies its lamps. Cleared lamps go dark at the next cw_annunciation cycle.', completion: 'done at once', errors: [] },
    };
    O.catalog.define({ code: 'CW_CTL', version: 1, title: 'Caution and warning system interface', manual: 'CW-SYSTEM', manualRev: 5, owner: 'cw', refs: ['CW-SYSTEM §3', 'CW-SYSTEM §4', 'CW-SYSTEM §5'], doc: 'Ship-wide caution and warning system: alarm state and acknowledge. Thresholds, classes, inhibits and latching are the installed programs cw_limits, cw_annunciation and cw_acknowledge on this host.', members });
    const lm = { configured: { kind: 'obs', type: 'BOOL', doc: 'Every comparator register has been loaded.' }, channels: { kind: 'obs', type: 'INT', doc: 'Channels in condition or holding an event report.' } };
    for (const [k, [type, unit, doc, lim]] of Object.entries(LIM_DECL)) lm[k] = { kind: 'setting', type, unit: type === 'NUM' ? undefined : unit, doc: doc + (type === 'NUM' ? ' (' + unit + ')' : ''), cap: ['lifesupport', 'computers'], primitive: true, protection: 'software', range: { limits: lim } };
    O.catalog.define({ code: 'CW_LOOP', version: 1, title: 'C&W sensor loop interface', manual: 'CW-SYSTEM', manualRev: 5, owner: 'cw', primitive: true, refs: ['CW-SYSTEM §5', 'CW-SYSTEM §8'], doc: 'Hardwired loop to the compartment sensor posts, fire detection panel, radiation and solar monitors, hull network, power telemetry, ECLSS status and trip units. Its comparators apply the limit registers loaded by the installed cw_limits program; an unloaded register makes no comparison.', members: lm });
    const codes = ['ALL'].concat(CODES);
    const am = {
      pending: { kind: 'obs', type: 'INT', doc: 'Channels in condition (or event reports) without a lit lamp, all codes.' },
      clearable: { kind: 'obs', type: 'INT', doc: 'Lit lamps whose condition has cleared and that were acknowledged.' },
      lit: { kind: 'obs', type: 'INT', doc: 'Lit lamps, all codes.' },
      annunciate: { kind: 'op', cap: ['lifesupport', 'computers'], params: { code: { type: 'ENUM', values: CODES.slice(), required: true, doc: 'Alarm code.' }, class: { type: 'ENUM', values: ['emergency', 'warning', 'caution'], required: true, doc: 'Class: emergency horn, warning chord or caution chime.' } }, result: 'OP<ACK>', errors: [], doc: 'Lights every pending channel of the code in the class (lamp flashes; tone or chime); lit lamps of the code in a lower class escalate.' },
      acknowledge: { kind: 'op', cap: ['routine', 'lifesupport', 'computers'], params: { code: { type: 'ENUM', values: codes, required: true, doc: 'ALL or one code.' } }, result: 'OP<ACK>', errors: [], doc: 'Silences tones and steadies lamps of the code.' },
      clear_acknowledged: { kind: 'op', cap: ['routine', 'lifesupport', 'computers'], params: { code: { type: 'ENUM', values: codes, required: true, doc: 'ALL or one code.' } }, result: 'OP<ACK>', errors: [], doc: 'Darkens lamps of the code whose condition has cleared and that were acknowledged.' },
      extinguish: { kind: 'op', cap: ['lifesupport', 'computers'], params: { code: { type: 'ENUM', values: CODES.slice(), required: true, doc: 'Alarm code.' } }, result: 'OP<ACK>', errors: ['E-CW-0904'], doc: 'Darkens every lamp of the code now, acknowledged or not (E-CW-0904); its channels are unchanged.' },
    };
    for (const c of CODES) {
      am['pending_' + codeLow(c)] = { kind: 'obs', type: 'INT', doc: 'Pending ' + DEF[c].label + ' channels.' };
      am['lit_' + codeLow(c)] = { kind: 'obs', type: 'INT', doc: 'Lit ' + DEF[c].label + ' lamps.' };
    }
    O.catalog.define({ code: 'CW_ANN', version: 1, title: 'C&W annunciator interface', manual: 'CW-SYSTEM', manualRev: 5, owner: 'cw', primitive: true, refs: ['CW-SYSTEM §4', 'CW-SYSTEM §8'], doc: 'Lamps, panel strips and tones of the caution and warning system. Programs decide which pending channel becomes an alarm of which class and when a lamp goes dark.', members: am });
    O.types.define('ACK', { title: 'Acknowledge operation', doc: 'Result of a CW_CTL or CW_ANN operation.', owner: 'cw' });
  }
  const sampleOf = (k, v) => { const d = LIM_DECL[k]; if (v === null || v === undefined) return O.sample(null, 'cw.loop', 'none', O.clock.t, 'not loaded'); return d && d[0] !== 'NUM' && O.DIMS[d[0]] ? O.sample(O.qty(d[0], v, d[1]), 'cw.loop') : O.sample(v, 'cw.loop'); };
  const opRes = (o, n, note) => O.op.update(o, { status: 'done', result: n, note });
  const dead = (o) => O.op.update(o, { status: 'failed', error: { code: 'R-DEV-0009', detail: 'C&W system not responding' } });
  const argCode = (args, all) => { const c = String(args && args.code !== undefined ? args.code : '').toUpperCase(); return all && c === 'ALL' ? null : CODES.includes(c) ? c : undefined; };
  function registerEquipment() {
    O.equip.add({
      id: ID, label: 'Caution and warning system', kind: 'controller', subsystem: 'computers', docTerminal: 'doc.ops', manual: 'CW-SYSTEM · revision 4',
      location: { area: 'Operations Centre', room: 'Operations Centre · SECTOR COMPUTERS', sector: 0 },
      interfaces: [{ code: 'CW_CTL', version: 1 }],
      impl: {
        alive,
        read(field) {
          if (!alive()) return O.sample(null, ID, 'none', -Infinity);
          const L = line();
          const obs = {
            active: () => active().length, unacknowledged: () => active().filter((a) => !a.acked).length, level: () => level() || 'none', most_severe: () => (L ? L.text : 'none'),
            supply: () => status().supply, battery: () => O.qty('FRACTION', S.bat * 100, '%'),
          };
          if (obs[field]) return O.sample(obs[field](), ID);
          return null;
        },
        call(member, args, o, ctx) {
          if (member !== 'acknowledge') { O.op.update(o, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'no endpoint for ' + member } }); return; }
          const r = acknowledge('all', null);
          if (ctx && ctx.terminal) for (const h of S.hist.slice(-r.n)) if (h.what === 'ack') h.terminal = ctx.terminal;
          O.op.update(o, r.ok ? { status: 'done', result: r.n, note: r.n + ' alarm(s) acknowledged' } : { status: 'failed', error: { code: 'R-DEV-0009', detail: r.error } });
        },
        inspect() { const s = status(); return { supply: s.supply, battery: Math.round(s.battery * 100) + ' %', annunciated: active().length, channels: s.channels }; },
      },
    });
    O.equip.add({
      id: 'cw.loop', label: 'C&W sensor loop and limit comparators', kind: 'sensor', subsystem: 'computers', host: ID, docTerminal: 'doc.ops', manual: 'CW-SYSTEM · revision 4',
      location: { area: 'Operations Centre', room: 'Operations Centre · SECTOR COMPUTERS', sector: 0 },
      interfaces: [{ code: 'CW_LOOP', version: 1 }],
      impl: {
        alive,
        read(field) {
          if (!alive()) return O.sample(null, 'cw.loop', 'none', -Infinity);
          if (field === 'configured') return O.sample(LIMITS.every((k) => lim(k) !== null), 'cw.loop');
          if (field === 'channels') return O.sample(Object.keys(S.chan).length, 'cw.loop');
          if (field in LIM_DECL) return sampleOf(field, S.lim[field]);
          return null;
        },
        set(name, value, o) {
          const d = LIM_DECL[name];
          if (!d) { O.op.update(o, { status: 'rejected', error: { code: 'R-DEV-0009', detail: name + ' has no endpoint' } }); return; }
          if (!alive()) { dead(o); return; }
          const v = O.isQty(value) ? (value.q === d[0] ? value.v : NaN) : typeof value === 'number' ? value : value && typeof value === 'object' && 'v' in value ? +value.v : parseFloat(value);
          if (!Number.isFinite(v) || v < d[3][0] || v > d[3][1]) { O.op.update(o, { status: 'rejected', error: { code: 'R-DEV-0009', detail: `${name}: value outside ${d[3][0]}..${d[3][1]} ${d[1]}` } }); return; }
          S.lim[name] = v;
          O.op.update(o, { status: 'done', result: value, note: 'loaded into cw.loop' });
        },
        inspect() { return { configured: LIMITS.every((k) => lim(k) !== null), channels: Object.keys(S.chan).length }; },
      },
    });
    O.equip.add({
      id: 'cw.annunciator', label: 'C&W annunciator (lamps, strips, tones)', kind: 'actuator', subsystem: 'computers', host: ID, docTerminal: 'doc.ops', manual: 'CW-SYSTEM · revision 4',
      location: { area: 'Operations Centre', room: 'Operations Centre · SECTOR COMPUTERS', sector: 0 },
      interfaces: [{ code: 'CW_ANN', version: 1 }],
      impl: {
        alive,
        read(field) {
          if (!alive()) return O.sample(null, 'cw.annunciator', 'none', -Infinity);
          if (field === 'pending') return O.sample(pendingList(null).length, 'cw.annunciator');
          if (field === 'clearable') return O.sample(S.alarms.filter((a) => !a.cond && a.acked).length, 'cw.annunciator');
          if (field === 'lit') return O.sample(S.alarms.length, 'cw.annunciator');
          let m = /^pending_([a-z_]+)$/.exec(field);
          if (m && CODES.includes(m[1].toUpperCase())) return O.sample(pendingList(m[1].toUpperCase()).length, 'cw.annunciator');
          m = /^lit_([a-z_]+)$/.exec(field);
          if (m && CODES.includes(m[1].toUpperCase())) { const c = m[1].toUpperCase(); return O.sample(S.alarms.filter((a) => a.code === c).length, 'cw.annunciator'); }
          return null;
        },
        call(member, args, o, ctx) {
          if (!alive()) { dead(o); return; }
          const by = ctx && (ctx.program || ctx.terminal) ? ctx.program || ctx.terminal : null;
          if (member === 'annunciate') {
            const c = argCode(args, false), cls = String(args && args.class);
            if (!c || !RANK[cls]) { O.op.update(o, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'annunciate needs a code and a class' } }); return; }
            const n = annunciate(c, cls, by);
            opRes(o, n, n + ' ' + c + ' lamp(s) ' + cls);
            return;
          }
          if (member === 'acknowledge' || member === 'clear_acknowledged') {
            const c = argCode(args, true);
            if (c === undefined) { O.op.update(o, { status: 'rejected', error: { code: 'R-DEV-0009', detail: member + ' needs ALL or an alarm code' } }); return; }
            if (member === 'acknowledge') { const r = acknowledge(c ? S.alarms.filter((a) => a.code === c).map((a) => a.id) : 'all', null); if (ctx && ctx.terminal) for (const h of S.hist.slice(-r.n)) if (h.what === 'ack') h.terminal = ctx.terminal; opRes(o, r.n, r.n + ' alarm(s) acknowledged'); return; }
            const n = clearAcknowledged(c);
            opRes(o, n, n + ' lamp(s) dark');
            return;
          }
          if (member === 'extinguish') {
            const c = argCode(args, false);
            if (!c) { O.op.update(o, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'extinguish needs an alarm code' } }); return; }
            const n = extinguish(c, by);
            opRes(o, n, n + ' ' + c + ' lamp(s) dark');
            return;
          }
          O.op.update(o, { status: 'rejected', error: { code: 'R-DEV-0009', detail: 'no endpoint for ' + member } });
        },
        inspect() { return { lit: S.alarms.length, pending: pendingList(null).length }; },
      },
    });
  }
  function defineDiag() {
    const D = (code, title, semantics, causes, refs) => O.diag.define({ code, owner: 'cw', title, reporter: 'caution and warning system', semantics, causes, refs });
    D('E-CW-0901', 'C&W sensor lost', 'A sensor or instrument that feeds the caution and warning loop stopped reporting. The loop cannot compare readings from it; channels it had in condition stay in condition until it reports again.', ['sensor unpowered (bus or breaker)', 'sensor destroyed', 'sensor post damaged'], ['CW-SYSTEM §5']);
    D('E-CW-0902', 'C&W on backup battery', 'The annunciator charger has no supply; the system runs on its own battery (24 h when full).', ['bus s1 not energised', 'eclss circuit breaker open'], ['CW-SYSTEM §6']);
    D('E-CW-0903', 'C&W backup battery low', 'The annunciator battery is below 10 % with no charger supply. At 0 % lamps, tones and the C&W programs stop.', ['long loss of bus s1'], ['CW-SYSTEM §6']);
    D('E-CW-0904', 'C&W alarm inhibited', 'The installed cw_annunciation program darkened the lamps of an inhibited alarm code; that alarm is no longer annunciated.', ['inhibit setting TRUE in cw_annunciation'], ['CW-SYSTEM §3']);
  }

  // ------------------------------------------------------------ C12: installed C&W programs (host cw.system)
  const PL = (lines) => lines.join('\n');
  const q = (n) => String(n).padStart(3, '0');
  function annunciationText() {
    const out = ['CONTROLLER cw_annunciation', '  RATE    1 Hz', '', 'SETTINGS', '  ann : CW_ANN = cw.annunciator'];
    for (const c of CODES) out.push('  inhibit_' + codeLow(c).padEnd(9) + ' : BOOL   = FALSE');
    out.push('', 'STEPS', '  010  READ ann.pending INTO pending', '  020  IF pending > 0');
    let n = 30;
    for (const c of CODES) {
      const lc = codeLow(c);
      out.push(`  ${q(n)}    READ ann.pending_${lc} INTO new_${lc}`, `  ${q(n + 10)}    IF new_${lc} > 0 AND NOT inhibit_${lc}`, `  ${q(n + 20)}      ann.annunciate`, `           code = ${c}`, `           class = ${DEF[c].cls}`, `  ${q(n + 30)}    ENDIF`);
      n += 40;
    }
    out.push(`  ${q(n)}  ENDIF`);
    n += 10;
    out.push(`  ${q(n)}  READ ann.clearable INTO clearable`, `  ${q(n + 10)}  IF clearable > 0`, `  ${q(n + 20)}    ann.clear_acknowledged`, '           code = ALL', `  ${q(n + 30)}  ENDIF`);
    n += 40;
    for (const c of CODES) {
      const lc = codeLow(c);
      out.push(`  ${q(n)}  IF inhibit_${lc}`, `  ${q(n + 10)}    READ ann.lit_${lc} INTO lit_${lc}`, `  ${q(n + 20)}    IF lit_${lc} > 0`, `  ${q(n + 30)}      ann.extinguish`, `           code = ${c}`, `  ${q(n + 40)}    ENDIF`, `  ${q(n + 50)}  ENDIF`);
      n += 60;
    }
    out.push('END');
    return PL(out);
  }
  const PROGRAMS = [
    { id: 'cw.limits', name: 'cw_limits', kind: 'controller', host: ID, subsystem: 'computers', terminals: ['term.computers.prog', 'term.lifesupport.prog'], text: PL([
      'CONTROLLER cw_limits',
      '  RATE    10 s',
      '',
      'SETTINGS',
      '  loop            : CW_LOOP   = cw.loop',
      '  dpdt_limit      : NUM       = 0.3        -- kPa/min, pressure falling',
      '  dpdt_hold       : DURATION  = 30 s',
      '  ppo2_low        : PRESSURE  = 16 kPa',
      '  ppo2_high       : PRESSURE  = 30 kPa',
      '  ppo2_band       : PRESSURE  = 0.5 kPa',
      '  co2_high        : PRESSURE  = 1.0 kPa',
      '  co_high         : NUM       = 55         -- ppm, 1 h exposure limit',
      '  nh3_high        : NUM       = 30         -- ppm, 1 h exposure limit',
      '  gas_clear       : NUM       = 0.9        -- fraction of a gas limit that clears',
      '  dose_rate_limit : DOSE_RATE = 100 uSv/h',
      '  dose_clear      : NUM       = 0.8',
      '  soc_low         : FRACTION  = 20 %',
      '  soc_band        : FRACTION  = 2 %',
      '  storm_quiet     : DURATION  = 60 s',
      '  lss_delay       : DURATION  = 15 s       -- both units off this long (switchover gap)',
      '',
      'STEPS',
      '  010  SET loop.dpdt_limit VALUE dpdt_limit',
      '  020  SET loop.dpdt_hold VALUE dpdt_hold',
      '  030  SET loop.ppo2_low VALUE ppo2_low',
      '  040  SET loop.ppo2_low_clear VALUE ppo2_low + ppo2_band',
      '  050  SET loop.ppo2_high VALUE ppo2_high',
      '  060  SET loop.ppo2_high_clear VALUE ppo2_high - ppo2_band',
      '  070  SET loop.co2_high VALUE co2_high',
      '  080  SET loop.co2_clear VALUE co2_high * gas_clear',
      '  090  SET loop.co_high VALUE co_high',
      '  100  SET loop.co_clear VALUE co_high * gas_clear',
      '  110  SET loop.nh3_high VALUE nh3_high',
      '  120  SET loop.nh3_clear VALUE nh3_high * gas_clear',
      '  130  SET loop.dose_rate_limit VALUE dose_rate_limit',
      '  140  SET loop.dose_rate_clear VALUE dose_rate_limit * dose_clear',
      '  150  SET loop.soc_low VALUE soc_low',
      '  160  SET loop.soc_clear VALUE soc_low + soc_band',
      '  170  SET loop.storm_quiet_hold VALUE storm_quiet',
      '  180  SET loop.lss_lost_delay VALUE lss_delay',
      'END',
    ]) },
    { id: 'cw.annunciation', name: 'cw_annunciation', kind: 'controller', host: ID, subsystem: 'computers', terminals: ['term.computers.prog', 'term.lifesupport.prog'], text: annunciationText() },
    { id: 'cw_acknowledge', name: 'cw_acknowledge', kind: 'procedure', host: ID, subsystem: 'computers', terminals: ['term.computers.prog', 'term.lifesupport.prog'], text: PL([
      'PROCEDURE cw_acknowledge',
      '',
      'SETTINGS',
      '  ann   : CW_ANN = cw.annunciator',
      '  scope : TEXT   = "ALL"        -- ALL or one alarm code',
      '',
      'STEPS',
      '  010  ann.acknowledge',
      '         code = scope',
      '         RESULT ack',
      '  020  ann.clear_acknowledged',
      '         code = scope',
      '         RESULT dark',
      'END',
    ]) },
  ];
  for (const [ctl, label] of [['cw.ack.ops_main', 'ops_main'], ['cw.ack.ops_alt', 'ops_alt'], ['cw.ack.haven_a', 'haven_a']]) {
    PROGRAMS.push({ id: 'cw.bind_ack_' + label, name: 'bind_ack_' + label, kind: 'binding', host: ID, subsystem: 'computers', terminals: ['term.computers.prog', 'term.lifesupport.prog'], text: PL(['BINDING bind_ack_' + label, '  ON      ' + ctl + ' PRESSED', '  RUN     cw_acknowledge', '  REPEAT  IGNORE', 'END']) });
  }
  PROGRAMS.push({ id: 'cw.bind_fire_silence', name: 'bind_fire_silence', kind: 'binding', host: ID, subsystem: 'computers', terminals: ['term.computers.prog', 'term.lifesupport.prog'], text: PL(['BINDING bind_fire_silence', '  ON      fire.panel.silence_button PRESSED', '  RUN     cw_acknowledge', '          scope = "FIRE"', '  REPEAT  IGNORE', 'END']) });
  function installPrograms() {
    if (!O.prog || typeof O.prog.install !== 'function') return;
    for (const d of PROGRAMS) {
      if (O.prog.get(d.id)) { if (typeof O.prog.upgradeFactory === 'function') O.prog.upgradeFactory(Object.assign({ by: 'installation record' }, d)); continue; }
      try { const r = O.prog.install(Object.assign({ rev: 1, by: 'installation record' }, d)); if (r && r.ok === false) H.warn('ops-cw: install ' + d.id + ' refused'); } catch (e) { H.warn('ops-cw: install ' + d.id + ' threw ' + e.message); }
    }
  }

  // ------------------------------------------------------------ CW-SYSTEM manual (doc.ops)
  const DS = (n, h, body, mono) => (mono ? { n: String(n), h: '§' + n + '  ' + h, body, mono: true } : { n: String(n), h: '§' + n + '  ' + h, body });
  // Note: the schematic member block is generated from the same declarations as the language validator.
  function memberTable() {
    const methods = [], events = [], observations = [], settings = [], others = [];
    const type = (m) => (m.type || '—') + (m.unit ? ' [' + m.unit + ']' : '') + (m.values && m.values.length ? ' {' + m.values.join(' | ') + '}' : '');
    const line = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    for (const code of ['CW_CTL', 'CW_LOOP', 'CW_ANN']) {
      const c = O.catalog.get(code, 1);
      if (!c) continue;
      const dest = { op: methods, event: events, obs: observations, setting: settings };
      const group = (kind) => dest[kind] || others;
      const target = group('op');
      target.push(code + ' v' + c.version);
      for (const [name, m] of Object.entries(c.members || {})) {
        if (m.kind === 'op') {
          methods.push(name, line(m.doc) || 'No operation description is registered.');
          const params = Object.entries(m.params || {});
          for (const [pname, p] of params) {
            const extra = p.required === false || p.optional ? ' (optional' + (p.default !== undefined ? '; default ' + p.default : '') + ')' : p.default !== undefined ? ' (default ' + p.default + ')' : '';
            methods.push('  PARAM ' + pname + ' : ' + type(p) + ' · ' + (line(p.doc) || 'No parameter description is registered.') + extra);
          }
          methods.push('  RETURN : ' + (m.result || '—') + ' · ' + (line(m.completion) || 'Operation status is reported by its handle.'));
        } else {
          group(m.kind).push(String(m.kind || 'member').toUpperCase() + ' ' + name + ' · ' + type(m) + ' · ' + line(m.doc));
        }
      }
    }
    const out = [];
    if (methods.length) out.push('METHODS', ...methods);
    if (events.length) out.push('EVENTS', ...events);
    if (observations.length) out.push('OBSERVATIONS', ...observations);
    if (settings.length) out.push('SETTINGS', ...settings);
    if (others.length) out.push('OTHER MEMBERS', ...others);
    return out.filter(Boolean).join('\n');
  }
  // Note: the page lists the registered C&W codes as structured entries, not as a legacy text sheet.
  const errorCodes = () => O.diag.defs().filter((d) => d.owner === 'cw').map((d) => d.code).sort();
  function defineDocs() {
    const list = CODES.map((c) => DEF[c].cls.toUpperCase() + ' · ' + DEF[c].label + ' · ' + DEF[c].text).join('\n');
    const sections = [
        DS(1, 'Purpose and classes', `The caution and warning system (C&W, ${ID}) annunciates a short list of conditions everywhere aboard: a tone heard ship-wide and a lamp strip on every status panel, gate panel and open console. It follows the station classes:

  EMERGENCY  red     FIRE, ΔP/Δt, ATM
  WARNING    amber   radiation storm, dose rate, power critical, life support lost
  CAUTION    yellow  hull impact, automation failed, protective trip, C&W sensor lost
  ADVISORY   —       every other diagnostic: terminals only, no tone, no lamp

Details (source sensor, time, value) are read at the Operations Centre and Alternate Operations consoles, view "Caution & warning".`),
        DS(2, 'Alarm list and software chain', list + `

Hardware: the sensor loop (cw.loop, CW_LOOP) reads the fire detection panel's compartment detectors, compartment sensor posts (pressure, ppO2, ppCO2, CO, NH3), area radiation monitors, the solar monitor, the hull acoustic network, power management telemetry, ECLSS unit status, breaker trip units, thermal controller trips and the controllers' run reports. Its comparators put a channel in condition against the limit registers; event reports (impact, failed run) wait in its buffer for 5 min. The annunciator (cw.annunciator, CW_ANN) drives lamps and tones.

Installed programs on ${ID} (source at the Sector computers and Life support programming terminals):
  cw_limits         CONTROLLER, every 10 s  loads thresholds, clear points and hold times into cw.loop
  cw_annunciation   CONTROLLER, 1 Hz         pending channel → alarm of its class; inhibits; lamps dark when cleared and acknowledged
  cw_acknowledge    PROCEDURE               acknowledge, then darken cleared lamps
  bind_ack_*        BINDING                  C&W ACKNOWLEDGE buttons at Ops, Alt Ops and Haven A
  bind_fire_silence BINDING                  fire panel SILENCE → cw_acknowledge scope = "FIRE"

C&W does not forecast: small debris is annunciated after impact registration; radiation storms after the solar monitor sees the flare or protons. A sensor that stops reporting raises C&W SENSOR LOST; no value is substituted.`, true),
        DS(3, 'Thresholds and inhibits', `Baseline settings of cw_limits (edit and Save at the Life support or Sector computers programming terminal; the next 10 s cycle loads them):

  dpdt_limit       0.3 kPa/min   pressure falling faster (5 s samples)
  dpdt_hold        30 s          ΔP/Δt channel hold after last exceedance
  ppo2_low         16 kPa        ATM low O2; clears at ppo2_low + ppo2_band (0.5 kPa)
  ppo2_high        30 kPa        ATM high O2; clears at ppo2_high − ppo2_band
  co2_high         1.0 kPa       ATM CO2; clears at co2_high × gas_clear (0.9)
  co_high          55 ppm        ATM carbon monoxide (1 h exposure limit)
  nh3_high         30 ppm        ATM ammonia (1 h exposure limit)
  dose_rate_limit  100 uSv/h     DOSE RATE in occupied compartment; clears × dose_clear (0.8)
  soc_low          20 %          POWER CRITICAL with generation below load; clears + soc_band (2 %)
  storm_quiet      60 s          RADIATION STORM clears after monitor reads quiet this long
  lss_delay        15 s          LIFE SUPPORT LOST after both units are off this long

cw_annunciation inhibit_<alarm> (FALSE): inhibit_fire, inhibit_dpdt, inhibit_atm, inhibit_rad_storm, inhibit_rad_dose, inhibit_pwr_crit, inhibit_lss_lost, inhibit_impact, inhibit_auto_fail, inhibit_trip, inhibit_sensor. TRUE stops annunciating that alarm and darkens its lamps (E-CW-0904); the loop keeps the channel in condition.

Observations: ${ID} active, unacknowledged, level, most_severe, supply, battery; cw.loop configured and channels; cw.annunciator pending, clearable, lit and per-code pending_<alarm> / lit_<alarm>.

Hull airlocks are not monitored for ΔP/Δt. Saved threshold changes load at the next cw_limits cycle; Save does not itself raise or clear an alarm.`, true),
        DS(4, 'Annunciation and acknowledge', `A new alarm flashes its lamp. EMERGENCY repeats a two-tone horn and WARNING a pulsed low chord until acknowledged; each new CAUTION sounds one soft chime. Press a C&W ACKNOWLEDGE button (Operations Centre desk, Alternate Operations, Haven A): cw_acknowledge silences tones, steadies lamps and darkens cleared lamps. A later-cleared lamp goes dark at the next cw_annunciation cycle. Higher-class repeats and new alarms flash again. Event alarms go dark once acknowledged.`),
        DS(5, 'Sensors and areas', `Compartment alarms use sensor posts read over the C&W hardwired loop, independent of the data network. FIRE comes from fire.panel detector heads on the panel loop; the panel and detectors run on their own battery (about 24 h), independent of sector buses (FIRE-SAFETY §2). Detector alarms include compartment, detector ID, sensed condition and time; CONFIRMED means a second criterion agrees. Smoke may alarm neighbouring volumes; the alarm does not locate its source. An NH3 alarm is ATM, not FIRE. A dead panel raises one C&W SENSOR LOST while retaining FIRE channels in condition. Dose rate comes from the occupied compartment monitor. A source that stops reporting leaves its last alarm condition unknown, not clear.`),
        DS(6, 'Independent power', `The annunciator has its own battery charged from bus s1 (${CHARGER_KW} kW). On charger loss it works about 24 h (E-CW-0902); below 10 % it raises E-CW-0903. At 0 %, lamps, tones and C&W programs stop. Empty recharge takes about 12 h. Sensor posts use their sector buses; a dead bus raises C&W SENSOR LOST for its compartments.`),
        Object.assign(DS(7, 'Error codes', ''), { errors: errorCodes() }),
        DS(8, 'Methods and members (CW_CTL, CW_LOOP, CW_ANN)', memberTable(), true),
      ];
    // Note: keep the short source lines as independent schematic entries.
    for (const s of sections) if (!s.mono) s.body = String(s.body).split('\n').map((x) => x.trim().replace(/\s+/g, ' ')).filter(Boolean).join('\n');
    O.docs.add({
      id: 'CW-SYSTEM', rev: 5, title: 'Caution and warning system', kind: 'equipment', terminal: 'doc.ops',
      covers: { interfaces: ['CW_CTL@1', 'CW_LOOP@1', 'CW_ANN@1'], equipment: [ID, 'cw.loop', 'cw.annunciator'], errors: ['E-CW-0901', 'E-CW-0902', 'E-CW-0903', 'E-CW-0904'], ops: ['acknowledge', 'annunciate', 'clear_acknowledged', 'extinguish'] },
      sections,
    });
  }

  // ------------------------------------------------------------ persistence
  function save() { return JSON.parse(JSON.stringify(S)); }
  function load(d) {
    const f = fresh();
    S = Object.assign(f, d || {});
    delete S.set;
    // Note: saves from before C12 hold no limit table: the loop starts unloaded until cw_limits runs.
    S.lim = Object.assign(blankLim(), (d && d.lim) || {});
    if (!S.chan || typeof S.chan !== 'object') S.chan = {};
    if (!Array.isArray(S.alarms)) S.alarms = [];
    if (!Array.isArray(S.hist)) S.hist = [];
    if (!Number.isFinite(S.bat)) S.bat = 1;
    if (!S.atm || typeof S.atm !== 'object') S.atm = {};
    if (!S.tox || typeof S.tox !== 'object') S.tox = {};
    if (!Number.isFinite(S.n)) S.n = 0;
    // Note: lit condition lamps of a pre-C12 save keep their channel so the restore does not read as a clear.
    for (const a of S.alarms) if (a.cond && !a.momentary && !S.chan[a.id]) S.chan[a.id] = { code: a.code, title: a.title, where: a.where, comp: a.comp, src: a.src, value: a.value, t: a.t, momentary: false };
    acc = 0;
  }

  O.cw = { active, acknowledge, level, history, annunciator, line, gateEmergency, status, DEF, DEFAULTS, CLASSES: ['emergency', 'warning', 'caution'], PROGRAMS: () => PROGRAMS.map((p) => p.id), get S() { return S; } };

  H.addModule({
    name: 'ops-cw',
    order: 99,
    headless: true,
    init() {
      defineCatalogue();
      defineDiag();
      defineDocs();
      registerEquipment();
      O.persist.register('cw', { save, load });
      H.events.on('ops-diag', onDiag);
      H.events.on('ops-lang', onLang);
      O.onTick('record', (dt) => tick(dt), 60, 'cw');
      if (O.native && typeof O.native.declare === 'function') O.native.declare('record:cw', 'sensor', 'C&W loop hardware: acquires posts, detectors and monitors and compares them with the limit registers loaded by cw_limits; charger and battery physics. Alarms, classes, inhibits and latching are cw_annunciation.', 'cw');
    },
    lateInit() {
      if (!charger && O.power && O.power.attach) { try { charger = O.power.attach(ID, { bus: 's1', circuit: 'eclss', kW: CHARGER_KW, priority: 1 }); } catch (e) { H.warn('ops-cw: power.attach failed: ' + e.message); } }
      if (O.net && !O.net.get(ID + '~net.sector.1')) { O.net.edge({ a: ID, b: 'net.sector.1' }); O.net.edge({ a: ID, b: 'net.core' }); }
      // Note: loop and annunciator are the C&W computer's own hardwired I/O.
      if (O.net) for (const x of ['cw.loop', 'cw.annunciator']) if (!O.net.get(x + '~' + ID)) O.net.edge({ id: x + '~' + ID, a: x, b: ID, kind: 'data' });
      // Note: registered so a restore that lacks installed programs installs the missing ones again.
      if (O.prog && typeof O.prog.installer === 'function') O.prog.installer(installPrograms);
    },
  });
})();
} catch (e) { __halcyonFileError("90-ops-cw.js", e); } }
